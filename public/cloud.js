// Automatic cloud backup: copies the profiles in store.js to the Worker API (api/src/worker.mjs) in the background.
// One way only (this device -> cloud): nothing is restored, local data is never read back or changed. No DOM code here.
// Needs only MQStore (getProfiles, onChange, SCHEMA). Every failure is caught, so it can never interrupt a game.
(function (root) {
  'use strict';

  const STATE_KEY = 'mathQuizBattle.cloud';   // device key + backup bookkeeping. Separate from the profiles, so exports never contain it.
  // The Worker only accepts browser requests from these exact web addresses (APP_ORIGIN in api/wrangler.jsonc); anywhere else backup stays off.
  // Each address has its own localStorage, so production and beta are separate devices with separate cloud backups.
  const APP_ORIGINS = ['https://math.jonchngau.workers.dev', 'https://math-beta.jonchngau.workers.dev'];
  // Worker `math-quiz-api` (api/wrangler.jsonc, workers_dev) on the same workers.dev account as the app. The one place to change if the API lives elsewhere.
  const API_BASE = 'https://math-quiz-api.jonchngau.workers.dev';
  const KEY_RE = /^mqk_[A-Za-z0-9_-]{43}$/;
  const START_DELAY_MS = 5000;        // first check shortly after the page loads, never during start-up
  const DEBOUNCE_MS = 15000;          // wait for changes to settle (answers and Playzone heartbeats save very often)
  const MAX_WAIT_MS = 120000;         // ...but never postpone an upload for longer than this while changes keep coming
  const RETRY_BASE_MS = 30000;        // retry delay after a failure, doubled each time
  const RETRY_MAX_MS = 900000;
  const TIMEOUT_MS = 20000;

  const MESSAGES = {
    offline: 'You are offline. Backup continues when the internet is back.',
    network: 'Could not reach the cloud. Will try again soon.',
    server: 'The cloud is busy or not answering. Will try again soon.',
    auth: 'The cloud did not accept this device. Backup is paused.',
    config: 'Cloud backup is not allowed from this web address. Backup is paused.',
    storage: 'This browser would not store the device key. Backup is paused.',
    rejected: 'The cloud did not accept some profile data, so those changes are not backed up.',
    unexpected: 'Backup hit an unexpected problem. Will try again soon.'
  };
  const RETRY_KINDS = ['network', 'server', 'unexpected'];

  class Failure extends Error { constructor(kind) { super(kind); this.kind = kind; } }

  // Same data -> same text, whatever the key order (the Worker returns keys in its own order).
  const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
    : JSON.stringify(v));

  const emptyState = () => ({ v: 1, deviceId: '', deviceKey: '', profiles: {}, conflicts: {}, lastBackupAt: 0, lastError: '' });

  function create(deps) {
    const store = deps.store;
    const storage = deps.storage;
    const doFetch = deps.fetch;
    const setT = deps.setTimeout;
    const clearT = deps.clearTimeout;
    const now = deps.now || Date.now;
    const isOnline = deps.isOnline || (() => true);
    const base = deps.apiBase || API_BASE;
    const allowedOrigins = [].concat(deps.allowedOrigin || APP_ORIGINS);
    const listeners = [];
    let state = emptyState();
    let reason = '';          // why backup is off: 'origin' | 'storage' | 'store' ('' = on)
    let halted = '';          // paused until the page is reloaded: 'auth' | 'config' | 'storage'
    let started = false;
    let timer = null;
    let firstDirtyAt = 0;
    let notBefore = 0;        // no upload before this time (retry back-off)
    let failures = 0;
    let running = null;
    let again = false;

    // ---------- bookkeeping in localStorage (key, versions, hashes; no profile data) ----------
    function loadState() {
      const out = emptyState();
      try {
        const raw = JSON.parse(storage.getItem(STATE_KEY));
        if (!raw || typeof raw !== 'object') return out;
        if (typeof raw.deviceKey === 'string' && KEY_RE.test(raw.deviceKey)) {
          out.deviceKey = raw.deviceKey;
          out.deviceId = typeof raw.deviceId === 'string' ? raw.deviceId.slice(0, 40) : '';
        }
        Object.entries(raw.profiles && typeof raw.profiles === 'object' ? raw.profiles : {}).forEach(([id, p]) => {
          if (p && Number.isInteger(p.version) && p.version >= 0 && typeof p.hash === 'string') {
            out.profiles[id] = { version: p.version, hash: p.hash, ...(typeof p.rejected === 'string' ? { rejected: p.rejected } : {}) };
          }
        });
        Object.entries(raw.conflicts && typeof raw.conflicts === 'object' ? raw.conflicts : {}).forEach(([id, c]) => {
          if (c && Number.isInteger(c.version)) out.conflicts[id] = { version: c.version, at: Number(c.at) || 0 };
        });
        out.lastBackupAt = Number.isFinite(raw.lastBackupAt) && raw.lastBackupAt > 0 ? raw.lastBackupAt : 0;
        out.lastError = typeof raw.lastError === 'string' ? raw.lastError.slice(0, 200) : '';
      } catch (error) { /* unreadable bookkeeping counts as none */ }
      return out;
    }
    function saveState() {
      try { storage.setItem(STATE_KEY, JSON.stringify(state)); return true; } catch (error) { return false; }
    }

    // ---------- status ----------
    const localProfiles = () => { try { return store.getProfiles(); } catch (error) { return []; } };
    function getStatus() {
      const local = localProfiles();
      const conflicts = local.filter(p => state.conflicts[p.id]).length;
      const rejected = local.some(p => state.profiles[p.id] && state.profiles[p.id].rejected);
      let error = reason ? '' : state.lastError;
      if (!reason && !error && rejected) error = MESSAGES.rejected;
      if (!reason && conflicts) error = `The cloud already holds different data for ${conflicts} profile${conflicts === 1 ? '' : 's'}. Backup of ${conflicts === 1 ? 'it is' : 'them is'} stopped so nothing is overwritten.`;
      return {
        enabled: !reason, paused: !!halted, reason, registered: !!state.deviceKey,
        lastBackupAt: state.lastBackupAt, error, conflicts, pending: timer !== null || running !== null
      };
    }
    function emit() { listeners.slice().forEach(fn => { try { fn(getStatus()); } catch (error) { /* a broken listener must not stop backups */ } }); }

    // ---------- talking to the Worker ----------
    // Resolves { status, data }. Rejects with Failure('network') when nothing answered. The key is only ever sent as the
    // Authorization header; it is never logged or put in an error.
    async function request(method, path, options) {
      const opts = options || {};
      const headers = {};
      if (opts.auth) headers.Authorization = 'Bearer ' + state.deviceKey;
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const abortTimer = controller ? setT(() => controller.abort(), TIMEOUT_MS) : null;
      let res;
      try {
        res = await doFetch(base + path, { method, headers, body: opts.body, cache: 'no-store', credentials: 'omit', ...(controller ? { signal: controller.signal } : {}) });
      } catch (error) {
        throw new Failure('network');
      } finally {
        if (abortTimer !== null) clearT(abortTimer);
      }
      let data = null;
      try { data = await res.json(); } catch (error) { /* empty or non-JSON body */ }
      return { status: res.status, data };
    }
    const failure = (res) => new Failure(res.status === 401 ? 'auth' : res.status === 403 ? 'config' : 'server');   // 429 and 5xx are retried

    async function digest(text) {
      const subtle = deps.subtle;
      if (subtle) {
        const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
        return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
      }
      let a = 0x811c9dc5, b = 0x01000193;   // fallback (no secure context): two 32-bit FNV-style hashes + length, only used to spot changes
      for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0; b = Math.imul(b + text.charCodeAt(i), 0x85ebca6b) >>> 0; }
      return `f${text.length}-${a.toString(16)}-${b.toString(16)}`;
    }

    async function ensureRegistered() {
      if (state.deviceKey) return;   // reuse the stored key on every later visit
      const res = await request('POST', '/api/v1/devices');
      if (res.status !== 201 || !res.data || !KEY_RE.test(res.data.deviceKey) || typeof res.data.deviceId !== 'string') throw failure(res);
      const stored = loadState();
      if (stored.deviceKey) { state = stored; return; }   // another tab registered first: keep its key, drop ours (nothing was uploaded with it)
      state.deviceKey = res.data.deviceKey;
      state.deviceId = res.data.deviceId.slice(0, 40);
      if (!saveState()) { state.deviceKey = ''; state.deviceId = ''; throw new Failure('storage'); }
    }

    function record(id, version, hash) {
      state.profiles[id] = { version, hash };
      state.lastBackupAt = now();
      state.lastError = '';
      saveState();
    }

    // The Worker says our version is stale. Never overwrite: either the cloud already holds exactly what we are sending
    // (an earlier upload whose reply was lost), or it holds something else, which stops this profile's backup.
    async function settleConflict(id, text, hash) {
      const cur = await request('GET', '/api/v1/profiles/' + encodeURIComponent(id), { auth: true });
      if (cur.status === 200 && cur.data && Number.isInteger(cur.data.version) && cur.data.profile) {
        if (canon(cur.data.profile) === text) { record(id, cur.data.version, hash); return; }
        state.conflicts[id] = { version: cur.data.version, at: now() };
        saveState();
        return;
      }
      if (cur.status === 404) { state.conflicts[id] = { version: 0, at: now() }; saveState(); return; }
      throw failure(cur);
    }

    async function backupProfile(source) {
      const id = source.id;
      if (state.conflicts[id]) return;
      const snapshot = JSON.parse(JSON.stringify(source));   // exactly what is hashed and sent, even if the game saves meanwhile
      const text = canon(snapshot);
      const hash = await digest(text);
      const known = state.profiles[id];
      if (known && (known.hash === hash || known.rejected === hash)) return;   // unchanged, or refused before: do not upload again
      const body = JSON.stringify({ baseVersion: known ? known.version : 0, schema: store.SCHEMA, profile: snapshot });
      const res = await request('PUT', '/api/v1/profiles/' + encodeURIComponent(id), { auth: true, body });
      if (res.status === 200 && res.data && Number.isInteger(res.data.version)) { record(id, res.data.version, hash); return; }
      if (res.status === 409) { await settleConflict(id, text, hash); return; }
      if (res.status === 400 || res.status === 413 || res.status === 422) {   // this profile's data is refused; keep backing up the others
        state.profiles[id] = { version: known ? known.version : 0, hash: known ? known.hash : '', rejected: hash };
        saveState();
        return;
      }
      throw failure(res);
    }

    async function backupAll() {
      const profiles = localProfiles().slice();
      if (!profiles.length) return;       // nothing to protect yet: do not register a device for an empty app
      await ensureRegistered();
      for (const profile of profiles) await backupProfile(profile);
    }

    // ---------- scheduling ----------
    const active = () => started && !reason && !halted;
    function schedule(afterMs) {
      if (!active()) return;
      const t = now();
      if (!firstDirtyAt) firstDirtyAt = t;
      const wait = Math.max(0, Math.min(afterMs, firstDirtyAt + MAX_WAIT_MS - t), notBefore - t);
      if (timer !== null) clearT(timer);
      timer = setT(() => { timer = null; run(); }, wait);
      emit();
    }

    async function cycle() {
      firstDirtyAt = 0;
      try {
        if (!isOnline()) { state.lastError = MESSAGES.offline; saveState(); return; }   // the 'online' event restarts it
        await backupAll();
        failures = 0;
        notBefore = 0;
        state.lastError = '';
        saveState();
      } catch (error) {
        const kind = error instanceof Failure ? error.kind : 'unexpected';
        state.lastError = MESSAGES[kind];
        saveState();
        if (!RETRY_KINDS.includes(kind)) halted = kind;
        else {
          failures += 1;
          notBefore = now() + Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_MAX_MS);
          schedule(0);
        }
      }
    }

    function run() {
      if (running) { again = true; return running; }
      running = cycle().finally(() => {
        running = null;
        if (again) { again = false; schedule(DEBOUNCE_MS); }
        emit();
      });
      return running;
    }

    function start() {
      if (started) return api;
      started = true;
      if (!store || typeof store.onChange !== 'function' || typeof doFetch !== 'function' || !storage) reason = 'store';
      else if (!allowedOrigins.includes(deps.origin)) reason = 'origin';
      else {
        state = loadState();
        if (!saveState()) reason = 'storage';   // also proves the key can be kept before any device is registered
      }
      if (!reason) {
        store.onChange(() => schedule(DEBOUNCE_MS));
        if (deps.onOnline) deps.onOnline(() => { if (halted) return; failures = 0; notBefore = 0; schedule(2000); });
        schedule(START_DELAY_MS);
      }
      emit();
      return api;
    }

    const api = {
      start, getStatus,
      onStatus(fn) { if (typeof fn === 'function') listeners.push(fn); },
      // Resolves when no upload is in progress (for tests).
      async idle() { while (running) await running; }
    };
    return api;
  }

  const api = { create, STATE_KEY, APP_ORIGINS, API_BASE };
  if (typeof window !== 'undefined') {
    let storage = null;
    try { storage = root.localStorage; } catch (error) { /* blocked storage: backup stays off */ }
    Object.assign(api, create({
      store: root.MQStore,
      storage,
      fetch: typeof root.fetch === 'function' ? root.fetch.bind(root) : null,
      setTimeout: root.setTimeout.bind(root),
      clearTimeout: root.clearTimeout.bind(root),
      now: () => Date.now(),
      isOnline: () => !root.navigator || root.navigator.onLine !== false,
      onOnline: (fn) => root.addEventListener('online', fn),
      origin: root.location && root.location.origin,
      subtle: root.crypto && root.crypto.subtle
    })).start();
  }
  root.MQCloud = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
