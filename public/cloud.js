// Cloud profile sync: copies the profiles in store.js to the Worker API (api/src/worker.mjs) in the background (upload),
// and notices when another device using the same key has uploaded newer data (download).
// Sync is OFF until a parent turns it on (no device is registered and nothing is uploaded before that). Once on, uploads are automatic.
// An ordinary update from another device ('new' / 'update') is applied by applyUpdates() after one tap on "Update now". Everything else
// (first connection, restore, conflicts) still needs a parent's choice (restore / keepLocal). Local data only changes through the
// store's own applyBackup(), never while a game is active, and conflicting edits are never merged or overwritten silently.
// No DOM code here. Needs MQStore (getProfiles, getProfile, onChange, parseBackup, applyBackup, SCHEMA, MAX_PROFILES).
// Every failure is caught, so it can never interrupt a game.
(function (root) {
  'use strict';

  const STATE_KEY = 'mathQuizBattle.cloud';   // device key + backup bookkeeping. Separate from the profiles, so exports never contain it.
  const PREF_KEY = 'mathQuizBattle.cloudPref';   // this device's On/Off choice ({ on: true } = on). Missing or unreadable = OFF (the default).
  // The Worker only accepts browser requests from these exact web addresses (APP_ORIGIN in api/wrangler.jsonc); anywhere else backup stays off.
  // Each address has its own localStorage, so production and beta are separate devices with separate cloud backups.
  const APP_ORIGINS = ['https://math.jonchngau.workers.dev', 'https://math-beta-math.jonchngau.workers.dev'];
  // Worker `math-quiz-api` (api/wrangler.jsonc, workers_dev) on the same workers.dev account as the app. The one place to change if the API lives elsewhere.
  const API_BASE = 'https://math-quiz-api.jonchngau.workers.dev';
  const KEY_RE = /^mqk_[A-Za-z0-9_-]{43}$/;
  const START_DELAY_MS = 5000;        // first check shortly after the page loads, never during start-up
  const DEBOUNCE_MS = 3000;           // upload this long after the last meaningful change
  const MAX_WAIT_MS = 30000;          // ...but never postpone an upload for longer than this while changes keep coming (also the wait for heartbeat-only saves)
  const RETRY_BASE_MS = 30000;        // retry delay after a failure, doubled each time
  const RETRY_MAX_MS = 900000;
  const TIMEOUT_MS = 20000;
  const POLL_MS = 300000;             // look for updates from other devices every 5 minutes while the app is open
  const VISIBLE_GAP_MS = 30000;       // ...and when the app becomes visible again, unless it just checked
  const ID_RE = /^[A-Za-z0-9_-]{1,30}$/;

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

  const emptyState = () => ({ v: 1, deviceId: '', deviceKey: '', profiles: {}, conflicts: {}, declined: {}, lastBackupAt: 0, lastError: '' });

  function create(deps) {
    const store = deps.store;
    const storage = deps.storage;
    const doFetch = deps.fetch;
    const setT = deps.setTimeout;
    const clearT = deps.clearTimeout;
    const now = deps.now || Date.now;
    const isOnline = deps.isOnline || (() => true);
    const isParentUnlocked = deps.isParentUnlocked || (() => false);   // key controls are parent-only: denied unless the caller proves it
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
    let dirty = false;        // a meaningful change (or turning sync on) is waiting to be uploaded
    const sigs = new Map();   // profile id -> its data without the running Playzone session, to tell real changes from heartbeats
    let switching = false;    // a key change is in progress
    let restoring = null;     // a restore / keep-local action is in progress (uploads wait for it)
    let wantCheck = false;    // the next run also asks the cloud whether other devices changed anything
    let lastCheckAt = 0;
    let pollTimer = null;
    let pending = [];         // updates found in the cloud: [{ id, kind: 'new'|'update'|'conflict', name, avatar, version, updatedAt }]
    const updateListeners = [];
    let remoteSeen = [];      // the last list shown to a parent (listRemote), so "Not now" also covers cloud-only profiles they skipped
    const isGameActive = deps.isGameActive || (() => false);
    const pollMs = deps.pollMs === undefined ? POLL_MS : deps.pollMs;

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
        Object.entries(raw.declined && typeof raw.declined === 'object' ? raw.declined : {}).forEach(([id, v]) => {
          if (Number.isInteger(v) && v > 0) out.declined[id] = v;   // cloud version a parent chose "Not now" for
        });
        out.lastBackupAt = Number.isFinite(raw.lastBackupAt) && raw.lastBackupAt > 0 ? raw.lastBackupAt : 0;
        out.lastError = typeof raw.lastError === 'string' ? raw.lastError.slice(0, 200) : '';
      } catch (error) { /* unreadable bookkeeping counts as none */ }
      return out;
    }
    function saveState() {
      try { storage.setItem(STATE_KEY, JSON.stringify(state)); return true; } catch (error) { return false; }
    }

    // ---------- the On/Off choice (read from storage each time, so it applies at once, also across tabs) ----------
    function prefOn() {
      try { const raw = JSON.parse(storage.getItem(PREF_KEY)); return !!(raw && raw.on === true); } catch (error) { return false; }
    }
    function savePref(on) {
      try { storage.setItem(PREF_KEY, JSON.stringify({ on })); return true; } catch (error) { return false; }
    }

    // ---------- status ----------
    const localProfiles = () => { try { return store.getProfiles(); } catch (error) { return []; } };
    function getStatus() {
      const local = localProfiles();
      const conflicts = local.filter(p => state.conflicts[p.id]).length;
      const rejected = local.some(p => state.profiles[p.id] && state.profiles[p.id].rejected);
      const userOn = prefOn();
      const why = reason || (userOn ? '' : 'user');   // 'user' = a parent turned backup off on this device
      let error = why ? '' : state.lastError;
      if (!why && !error && rejected) error = MESSAGES.rejected;
      if (!why && conflicts) error = `The cloud and this device both changed ${conflicts} profile${conflicts === 1 ? '' : 's'}. Backup of ${conflicts === 1 ? 'it is' : 'them is'} stopped until a parent chooses which data to keep (Settings > Cloud).`;
      const syncing = running !== null;
      // One clear state: 'syncing' while a request is in progress (never also 'waiting'), 'failed' when there is an error to show.
      const syncState = why ? '' : syncing ? 'syncing' : error ? 'failed' : (dirty && timer !== null) ? 'waiting' : 'synced';
      return {
        enabled: !why, backupOn: userOn, paused: !!halted, reason: why, registered: !!state.deviceKey, syncState, syncing,
        lastBackupAt: state.lastBackupAt, error, conflicts, pending: syncState === 'waiting',
        updates: pending.length, newUpdates: getUpdates().filter(u => !u.declined).length
      };
    }
    // Updates other devices made, with `declined: true` for versions a parent already said "Not now" to.
    const getUpdates = () => pending.map(u => ({ ...u, declined: !!(state.declined[u.id] >= u.version) }));
    function emitUpdates() { updateListeners.slice().forEach(fn => { try { fn(getUpdates()); } catch (error) { /* a broken listener must not stop sync */ } }); }
    function emit() { listeners.slice().forEach(fn => { try { fn(getStatus()); } catch (error) { /* a broken listener must not stop backups */ } }); }

    // ---------- talking to the Worker ----------
    // Resolves { status, data }. Rejects with Failure('network') when nothing answered. The key is only ever sent as the
    // Authorization header; it is never logged or put in an error.
    async function request(method, path, options) {
      const opts = options || {};
      const headers = {};
      if (opts.key) headers.Authorization = 'Bearer ' + opts.key;   // a key being checked, not yet this device's key
      else if (opts.auth) headers.Authorization = 'Bearer ' + state.deviceKey;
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
      if (!prefOn()) return;   // turned off while preparing: send nothing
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
      if (!profiles.length || !prefOn()) return;   // nothing to protect yet (do not register a device for an empty app), or backup is off
      await ensureRegistered();
      for (const profile of profiles) {
        if (!prefOn()) return;   // turned off during this run: the upload already on the wire finishes, nothing new starts
        await backupProfile(profile);
      }
    }


    // ---------- updates from other devices ----------
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const localHash = async (profile) => digest(canon(clone(profile)));
    const errorFor = (status) => (status === 401 ? 'rejected' : status === 403 ? 'unavailable' : status === 429 ? 'busy' : 'server');

    // 'new' (not on this device), 'update' (cloud newer, nothing changed here since the last sync), 'conflict' (both changed,
    // or the same profile exists on both without ever having been synced), 'current' (nothing to do) or '' (deleted here: left alone).
    async function classify(id, version) {
      const local = store.getProfile(id);
      const known = state.profiles[id];
      if (!local) return known ? '' : 'new';
      if (state.conflicts[id]) return 'conflict';
      if (!known) return 'conflict';
      if (version <= known.version) return 'current';
      return known.hash === await localHash(local) ? 'update' : 'conflict';
    }

    // One small read (GET /api/v1/version). Profile data is only downloaded for names of brand-new cloud profiles.
    async function checkRemote() {
      if (!state.deviceKey) return;
      const res = await request('GET', '/api/v1/version', { auth: true });
      if (res.status !== 200 || !res.data || !Array.isArray(res.data.profiles)) throw failure(res);
      lastCheckAt = now();
      const found = [];
      for (const c of res.data.profiles) {
        if (!c || typeof c.id !== 'string' || !ID_RE.test(c.id) || !Number.isInteger(c.version) || c.version < 1) continue;
        const kind = await classify(c.id, c.version);
        if (kind === 'new' || kind === 'update' || kind === 'conflict') found.push({ id: c.id, kind, version: c.version, updatedAt: Number(c.updatedAt) || 0 });
      }
      let names = {};
      if (found.some(f => f.kind === 'new')) {
        const all = await request('GET', '/api/v1/profiles', { auth: true });
        if (all.status === 200 && all.data && Array.isArray(all.data.profiles)) {
          all.data.profiles.forEach(p => { if (p && p.profile && typeof p.profile.id === 'string') names[p.profile.id] = p.profile; });
        }
      }
      const next = found.map(f => {
        const local = store.getProfile(f.id);
        const p = local || names[f.id] || {};
        return { ...f, name: String(p.name || 'A profile').slice(0, 30), avatar: String(p.icon || p.avatar || '').slice(0, 16) };
      });
      if (!prefOn()) return;   // turned off while checking: offer nothing
      const before = canon(getUpdates());
      pending = next.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      if (canon(getUpdates()) !== before) emitUpdates();
    }

    // Declines the listed pending updates (all when no list is given) at their current cloud version: nothing changes on
    // this device, and the same version is not offered again. A newer cloud version is offered again.
    function declineUpdates(ids) {
      const only = Array.isArray(ids) ? ids : null;
      let changed = false;
      pending.concat(remoteSeen.filter(r => r.kind !== 'current' && !pending.some(u => u.id === r.id))).forEach(u => { if ((!only || only.includes(u.id)) && state.declined[u.id] !== u.version) { state.declined[u.id] = u.version; changed = true; } });
      if (changed) { saveState(); emitUpdates(); emit(); }
      return { ok: true };
    }

    function exclusive(task) {
      if (restoring || switching) return Promise.resolve({ ok: false, error: 'busy' });
      const p = (async () => {
        try { return await task(); } catch (error) { return { ok: false, error: error instanceof Failure ? (error.kind === 'network' ? 'network' : 'server') : 'unexpected' }; }
      })();
      restoring = p;
      p.then(() => { if (restoring === p) restoring = null; schedule(2000); emit(); });
      return p;
    }

    function precheck(options, needConfirm) {
      if (!isParentUnlocked()) return { ok: false, error: 'parent' };
      if (needConfirm && (!options || options.confirmed !== true)) return { ok: false, error: 'confirm' };
      if (reason || !state.deviceKey) return { ok: false, error: 'unavailable' };
      if (!isOnline()) return { ok: false, error: 'offline' };
      return null;
    }

    // Lists the profiles in the cloud for a parent to choose from (initial connection or manual restore). Read-only.
    async function listRemote() {
      const denied = precheck(null, false);
      if (denied) return denied;
      let res;
      try { res = await request('GET', '/api/v1/profiles', { auth: true }); } catch (error) { return { ok: false, error: 'network' }; }
      if (res.status !== 200 || !res.data || !Array.isArray(res.data.profiles)) return { ok: false, error: errorFor(res.status) };
      const local = localProfiles();
      const profiles = [];
      for (const c of res.data.profiles) {
        const p = c && c.profile;
        if (!p || typeof p.id !== 'string' || !ID_RE.test(p.id) || !Number.isInteger(c.version) || c.version < 1) continue;
        const name = String(p.name || '').slice(0, 30);
        const mine = local.find(x => x.id === p.id);
        profiles.push({
          id: p.id, name, avatar: String(p.icon || p.avatar || '').slice(0, 16), version: c.version, updatedAt: Number(c.updatedAt) || 0,
          kind: await classify(p.id, c.version), localExists: !!mine, localName: mine ? mine.name : '',
          sameName: !mine && local.some(x => x.name.toLowerCase() === name.toLowerCase())
        });
      }
      remoteSeen = profiles;
      return { ok: true, profiles };
    }

    // Downloads and validates the listed cloud profiles without touching local data: { fetched } or { ok: false, error }.
    async function downloadProfiles(list) {
      const fetched = [];
      for (const id of list) {
        const res = await request('GET', '/api/v1/profiles/' + encodeURIComponent(id), { auth: true });
        if (res.status === 404) return { ok: false, error: 'missing' };
        if (res.status !== 200 || !res.data || !Number.isInteger(res.data.version) || !Number.isInteger(res.data.schema) || !res.data.profile) {
          return { ok: false, error: res.status === 200 ? 'bad_data' : errorFor(res.status) };
        }
        if (res.data.schema > store.SCHEMA) return { ok: false, error: 'schema' };
        if (res.data.profile.id !== id) return { ok: false, error: 'bad_data' };
        const parsed = store.parseBackup(JSON.stringify({ app: 'mathQuizBattle', schema: res.data.schema, profiles: [res.data.profile] }));
        if (parsed.error || parsed.skipped || parsed.profiles.length !== 1 || parsed.profiles[0].id !== id) return { ok: false, error: 'bad_data' };
        fetched.push({ id, version: res.data.version, profile: parsed.profiles[0], settings: parsed.settings });
      }
      return { fetched };
    }

    // Downloads the chosen cloud profiles into this device. Parent-only, needs { confirmed: true }, and { replaceIds } naming every
    // profile that already exists here (same id) the parent agreed to replace. All-or-nothing: every profile is downloaded and
    // validated first; the store then applies them in one save (with its Undo copy). Bookkeeping is written only after that succeeds.
    function restore(ids, options) {
      const denied = precheck(options, true);
      if (denied) return Promise.resolve(denied);
      const list = [...new Set(Array.isArray(ids) ? ids : [])];
      if (!list.length || !list.every(id => typeof id === 'string' && ID_RE.test(id))) return Promise.resolve({ ok: false, error: 'empty' });
      if (isGameActive()) return Promise.resolve({ ok: false, error: 'game' });
      const replaceIds = Array.isArray(options.replaceIds) ? options.replaceIds : [];
      return exclusive(async () => {
        await api.idle();
        const dl = await downloadProfiles(list);
        if (!dl.fetched) return dl;
        const fetched = dl.fetched;
        const local = localProfiles();
        const clashes = list.filter(id => local.some(p => p.id === id));
        if (clashes.some(id => !replaceIds.includes(id))) return { ok: false, error: 'replace', ids: clashes.filter(id => !replaceIds.includes(id)) };
        if (local.length + list.length - clashes.length > store.MAX_PROFILES) return { ok: false, error: 'full' };
        if (!isParentUnlocked()) return { ok: false, error: 'parent' };
        if (isGameActive()) return { ok: false, error: 'game' };   // a game may have started while downloading
        const result = store.applyBackup({ profiles: fetched.map(f => f.profile), skipped: 0, settings: fetched[0].settings }, 'merge');
        if (!result || result.imported !== true) return { ok: false, error: result && result.denied ? 'parent' : 'storage' };
        for (const f of fetched) {
          const mine = store.getProfile(f.id);
          if (!mine) continue;
          state.profiles[f.id] = { version: f.version, hash: await localHash(mine) };   // what is stored now == what the cloud holds: no upload, no false conflict
          delete state.conflicts[f.id];
          delete state.declined[f.id];
        }
        state.lastError = '';
        saveState();
        pending = pending.filter(u => !list.includes(u.id));
        emitUpdates();
        return { ok: true, restored: fetched.length, replaced: result.replaced, renamed: result.renamed };
      });
    }

    // "Update now": downloads and applies the ordinary updates ('new' / 'update') found in the cloud, with no parent step and no
    // second confirmation. Conflicts are never touched. Each profile is checked again right before it is applied: if it changed
    // on this device since the last sync, nothing is replaced. The store keeps an Undo copy (Profiles > Backup).
    function applyUpdates() {
      if (reason || !state.deviceKey || !prefOn()) return Promise.resolve({ ok: false, error: 'unavailable' });
      if (!isOnline()) return Promise.resolve({ ok: false, error: 'offline' });
      if (isGameActive()) return Promise.resolve({ ok: false, error: 'game' });
      const list = getUpdates().filter(u => !u.declined && (u.kind === 'new' || u.kind === 'update')).map(u => u.id);
      if (!list.length) return Promise.resolve({ ok: true, restored: 0 });
      return exclusive(async () => {
        await api.idle();
        const dl = await downloadProfiles(list);
        if (!dl.fetched) return dl;
        const checks = [];
        for (const f of dl.fetched) {
          const mine = store.getProfile(f.id);
          const known = state.profiles[f.id];
          if (state.conflicts[f.id]) return { ok: false, error: 'changed_here' };
          if (!mine) { if (known) continue; checks.push({ f, text: null }); continue; }   // deleted here: left alone
          if (!known) return { ok: false, error: 'changed_here' };
          if (f.version <= known.version) continue;   // already current
          const text = canon(clone(mine));
          if (known.hash !== await digest(text)) return { ok: false, error: 'changed_here' };
          checks.push({ f, text });
        }
        if (!checks.length) { pending = pending.filter(u => !list.includes(u.id)); emitUpdates(); return { ok: true, restored: 0 }; }
        const added = checks.filter(c => c.text === null).length;
        if (localProfiles().length + added > store.MAX_PROFILES) return { ok: false, error: 'full' };
        if (isGameActive()) return { ok: false, error: 'game' };
        for (const c of checks) {   // nothing is awaited from here to applyBackup: what was checked is what is replaced
          const now = store.getProfile(c.f.id);
          if ((now ? canon(clone(now)) : null) !== c.text) return { ok: false, error: 'changed_here' };
        }
        const result = store.applyBackup({ profiles: checks.map(c => c.f.profile), skipped: 0, settings: checks[0].f.settings }, 'merge', { cloudSync: true });
        if (!result || result.imported !== true) return { ok: false, error: 'storage' };
        for (const c of checks) {
          const mine = store.getProfile(c.f.id);
          if (!mine) continue;
          state.profiles[c.f.id] = { version: c.f.version, hash: await localHash(mine) };
          delete state.conflicts[c.f.id];
          delete state.declined[c.f.id];
        }
        state.lastError = '';
        saveState();
        pending = pending.filter(u => !list.includes(u.id));
        emitUpdates();
        return { ok: true, restored: checks.length };
      }).then(r => { if (!r.ok && r.error === 'changed_here') checkSoon(1000); return r; });
    }

    // Conflict choice "keep this device's data": uploads the local profile over the cloud copy, on purpose, after a parent confirmed.
    function keepLocal(id, options) {
      const denied = precheck(options, true);
      if (denied) return Promise.resolve(denied);
      if (typeof id !== 'string' || !ID_RE.test(id) || !store.getProfile(id)) return Promise.resolve({ ok: false, error: 'missing' });
      return exclusive(async () => {
        await api.idle();
        const cur = await request('GET', '/api/v1/profiles/' + encodeURIComponent(id), { auth: true });
        let baseVersion = 0;
        if (cur.status === 200 && cur.data && Number.isInteger(cur.data.version)) baseVersion = cur.data.version;
        else if (cur.status !== 404) return { ok: false, error: errorFor(cur.status) };
        const mine = store.getProfile(id);
        if (!mine) return { ok: false, error: 'missing' };
        const snapshot = clone(mine);
        const hash = await localHash(snapshot);
        const res = await request('PUT', '/api/v1/profiles/' + encodeURIComponent(id), { auth: true, body: JSON.stringify({ baseVersion, schema: store.SCHEMA, profile: snapshot }) });
        if (res.status === 200 && res.data && Number.isInteger(res.data.version)) {
          record(id, res.data.version, hash);
          delete state.conflicts[id];
          delete state.declined[id];
          saveState();
          pending = pending.filter(u => u.id !== id);
          emitUpdates();
          return { ok: true };
        }
        if (res.status === 409) return { ok: false, error: 'changed' };   // the cloud changed again meanwhile: look again
        if (res.status === 400 || res.status === 413 || res.status === 422) return { ok: false, error: 'refused' };
        return { ok: false, error: errorFor(res.status) };
      });
    }

    // ---------- scheduling ----------
    const active = () => started && !reason && !halted && prefOn();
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
      dirty = false;   // changes made from now on set it again, so nothing that happens during an upload is lost
      if (restoring) return;   // a restore is changing local data: uploads restart when it ends
      try {
        if (!isOnline()) { state.lastError = MESSAGES.offline; saveState(); return; }   // the 'online' event restarts it
        await backupAll();
        if (wantCheck) { if (prefOn()) await checkRemote(); wantCheck = false; }   // after the uploads, so a both-sides change is already marked as a conflict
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
          dirty = true;
          notBefore = now() + Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_MAX_MS);
          schedule(0);
        }
      }
    }

    function run() {
      if (running) { again = true; return running; }
      running = cycle().finally(() => {
        running = null;
        if (again) { again = false; dirty = true; schedule(DEBOUNCE_MS); }
        emit();
      });
      emit();   // 'syncing' shows at once
      return running;
    }

    // Data of a profile without its running Playzone session (that part changes at every heartbeat, about every 5 seconds).
    const signature = (profile) => { const c = clone(profile); if (c && c.playzone) delete c.playzone.session; return canon(c); };
    // Every store save lands here. A real change restarts the short wait (3 s, at most 30 s after the first unsent change).
    // A save that only moved the Playzone session clock does not restart it: it is uploaded with the next upload, at most 30 s later.
    function onStoreChange() {
      if (!active()) return;
      let meaningful = false;
      const seen = new Set();
      localProfiles().forEach(p => {
        seen.add(p.id);
        let sig = null;
        try { sig = signature(p); } catch (error) { /* unreadable: counts as changed */ }
        if (sig === null || sigs.get(p.id) !== sig) meaningful = true;
        sigs.set(p.id, sig);
      });
      Array.from(sigs.keys()).forEach(id => { if (!seen.has(id)) { sigs.delete(id); meaningful = true; } });
      dirty = true;
      if (meaningful || timer === null) schedule(meaningful ? DEBOUNCE_MS : MAX_WAIT_MS);
    }

    function checkSoon(ms) { if (!active()) return; wantCheck = true; schedule(ms); }
    function startPolling() {
      if (!pollMs) return;
      pollTimer = setT(() => { pollTimer = null; checkSoon(0); startPolling(); }, pollMs);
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
        localProfiles().forEach(p => { try { sigs.set(p.id, signature(p)); } catch (error) { /* counts as changed later */ } });
        store.onChange(onStoreChange);
        if (deps.onOnline) deps.onOnline(() => { if (halted) return; failures = 0; notBefore = 0; checkSoon(2000); });
        if (deps.onVisible) deps.onVisible(() => { if (now() - lastCheckAt >= VISIBLE_GAP_MS) checkSoon(1000); });
        startPolling();
        checkSoon(START_DELAY_MS);   // first backup pass and first update check shortly after the page loads
      }
      emit();
      return api;
    }

    // ---------- parent controls ----------
    // Turning backup off only stops future uploads: local data, the device key and everything already in the cloud stay.
    // Turning it on resumes with the same key (no new registration); changes made while off are uploaded then.
    function setEnabled(on) {
      on = !!on;
      if (!storage || !savePref(on)) return { ok: false, error: 'storage' };   // not saved: nothing changed
      if (!on) {
        if (timer !== null) { clearT(timer); timer = null; }
        firstDirtyAt = 0; dirty = false; wantCheck = false;
        if (pending.length) { pending = []; emitUpdates(); }   // no update offers while off (nothing stored is deleted)
      } else { halted = ''; failures = 0; notBefore = 0; dirty = true; checkSoon(2000); }
      emit();
      return { ok: true, enabled: on };
    }

    // The key is only ever handed out to a verified parent.
    function revealKey() {
      if (!isParentUnlocked()) return { ok: false, error: 'parent' };
      return state.deviceKey ? { ok: true, key: state.deviceKey } : { ok: false, error: 'none' };
    }

    // Asks the Worker whether `input` is a working device key. Read-only (GET /api/v1/version); changes nothing here.
    async function checkKey(input) {
      if (!isParentUnlocked()) return { ok: false, error: 'parent' };
      if (reason) return { ok: false, error: 'unavailable' };
      const key = String(input === undefined || input === null ? '' : input).trim();
      if (!KEY_RE.test(key)) return { ok: false, error: 'invalid' };
      if (key === state.deviceKey) return { ok: false, error: 'same' };
      if (!isOnline()) return { ok: false, error: 'offline' };
      let res;
      try { res = await request('GET', '/api/v1/version', { key }); } catch (error) { return { ok: false, error: 'network' }; }
      if (res.status === 200 && res.data && Number.isInteger(res.data.dataVersion) && Array.isArray(res.data.profiles)) return { ok: true, key, profiles: res.data.profiles.length };
      if (res.status === 401) return { ok: false, error: 'rejected' };
      if (res.status === 429) return { ok: false, error: 'busy' };
      if (res.status === 403) return { ok: false, error: 'unavailable' };
      if (res.status === 404 || res.status === 405 || res.status === 200) return { ok: false, error: 'unsupported' };   // the Worker cannot check keys
      return { ok: false, error: 'server' };
    }

    // Points this device at another cloud data space. Needs a verified parent and explicit { confirmed: true }.
    // Local profiles are never touched. Nothing is uploaded to the new space: backup is left OFF until a parent turns it on.
    async function connectKey(input, options) {
      if (!isParentUnlocked()) return { ok: false, error: 'parent' };
      if (!options || options.confirmed !== true) return { ok: false, error: 'confirm' };
      if (switching) return { ok: false, error: 'busy' };
      switching = true;
      try {
        const checked = await checkKey(input);   // validated again right before switching
        if (!checked.ok) return checked;
        if (!isParentUnlocked()) return { ok: false, error: 'parent' };
        const wasOn = prefOn();
        if (!savePref(false)) return { ok: false, error: 'storage' };
        if (timer !== null) { clearT(timer); timer = null; }
        firstDirtyAt = 0;
        await api.idle();   // an upload already on the wire finishes against the old key first
        const old = state;
        state = { ...emptyState(), deviceKey: checked.key };   // versions and hashes belonged to the old cloud space
        pending = [];
        if (!saveState()) { state = old; if (wasOn) savePref(true); emit(); return { ok: false, error: 'storage' }; }
        halted = ''; failures = 0; notBefore = 0;
        emitUpdates();
        emit();
        return { ok: true, profiles: checked.profiles };
      } finally {
        switching = false;
      }
    }

    const api = {
      start, getStatus, setEnabled, revealKey, checkKey, connectKey, listRemote, restore, applyUpdates, keepLocal, getUpdates, declineUpdates,
      onStatus(fn) { if (typeof fn === 'function') listeners.push(fn); },
      onUpdates(fn) { if (typeof fn === 'function') updateListeners.push(fn); },
      // Asks the cloud for updates now (the app calls this when it becomes visible; tests call it directly).
      checkNow() { checkSoon(0); },
      // Resolves when no upload is in progress (for tests).
      async idle() { while (running) await running; }
    };
    return api;
  }

  const api = { create, STATE_KEY, PREF_KEY, APP_ORIGINS, API_BASE };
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
      onVisible: (fn) => { if (root.document) root.document.addEventListener('visibilitychange', () => { if (!root.document.hidden) fn(); }); },
      isGameActive: () => !!((root.MQGame && root.MQGame.isActive()) || (root.MQPlayzone && root.MQPlayzone.current && root.MQPlayzone.current())),
      isParentUnlocked: () => !!(root.MQParent && root.MQParent.isUnlocked()),
      origin: root.location && root.location.origin,
      subtle: root.crypto && root.crypto.subtle
    })).start();
  }
  root.MQCloud = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
