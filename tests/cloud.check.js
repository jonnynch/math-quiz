// Checks for automatic cloud backup (public/cloud.js) against the REAL Worker (api/src/worker.mjs) and the real D1 migrations
// on in-memory SQLite, with a fake clock and a fake network. No real network, no browser.
const fs = require('fs');
const path = require('path');
const util = require('util');
const { DatabaseSync } = require('node:sqlite');
const { JSDOM } = require('jsdom');
const PUBLIC = path.join(__dirname, '..', 'public');
const STORE_FILE = path.join(PUBLIC, 'store.js');
const Cloud = require(path.join(PUBLIC, 'cloud.js'));
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
let unhandled = 0;
process.on('unhandledRejection', () => { unhandled++; });

const ORIGIN = 'https://math.example.test';
const LOCAL_KEY = 'mathQuizBattle.v1';
const KEY_RE = /^mqk_[A-Za-z0-9_-]{43}$/;
const logs = [];
['log', 'warn', 'error', 'info'].forEach(m => { console[m] = ((orig) => (...a) => { logs.push(a.map(String).join(' ')); if (m === 'log') orig(...a); })(console[m].bind(console)); });

// Minimal D1 stand-in (same as tests/api.check.js): batch is one atomic transaction.
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const dir = path.join(__dirname, '..', 'api', 'migrations');
  fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort().forEach(f => db.exec(fs.readFileSync(path.join(dir, f), 'utf8')));
  const runSync = (sql, args) => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
  const stmt = (sql, args = []) => ({
    sql, args, bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => runSync(sql, args)
  });
  return {
    raw: db, prepare: (sql) => stmt(sql),
    batch: async (list) => { db.exec('BEGIN'); try { const out = list.map(s => runSync(s.sql, s.args)); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  };
}

(async () => {
  const worker = (await import(path.join(__dirname, '..', 'api', 'src', 'worker.mjs'))).default;
  let ipCounter = 0;

  // ---- fake clock ----
  const clock = { t: 1700000000000, id: 0, timers: new Map() };
  const setT = (fn, ms) => { const id = ++clock.id; clock.timers.set(id, { at: clock.t + ms, fn }); return id; };
  const clearT = (id) => { clock.timers.delete(id); };
  async function advance(ms, cloud) {
    const target = clock.t + ms;
    for (;;) {
      let next = null;
      for (const [id, timer] of clock.timers) if (timer.at <= target && (!next || timer.at < next.timer.at)) next = { id, timer };
      if (!next) break;
      clock.timers.delete(next.id);
      clock.t = Math.max(clock.t, next.timer.at);
      next.timer.fn();
      await cloud.idle();
    }
    clock.t = target;
  }

  // ---- one test "device": its own localStorage + game store, talking to a shared fake cloud ----
  function newCloudServer() {
    const DB = fakeD1();
    const env = { DB, APP_ORIGIN: ORIGIN };
    const srv = { DB, env, down: false, dropReplyOnce: false, online: true, onlineHandlers: [], calls: [] };
    srv.fetch = async (url, init) => {
      const u = new URL(url);
      srv.calls.push({ method: init.method, path: u.pathname });
      if (srv.down) throw new TypeError('Failed to fetch');
      const res = await worker.fetch(new Request(url, { method: init.method, headers: { Origin: ORIGIN, 'CF-Connecting-IP': `203.0.113.${++ipCounter % 250}`, ...init.headers }, body: init.body }), env);
      if (srv.dropReplyOnce && init.method === 'PUT') { srv.dropReplyOnce = false; throw new TypeError('connection lost'); }   // the server saved it, the reply never arrived
      return res;
    };
    srv.puts = () => srv.calls.filter(c => c.method === 'PUT');
    srv.versions = () => Object.fromEntries(DB.raw.prepare('SELECT id, version FROM profiles').all().map(r => [r.id, r.version]));
    srv.read = async (key, id) => { const res = await worker.fetch(new Request(`https://api.example.test/api/v1/profiles/${id}`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${key}`, 'CF-Connecting-IP': `203.0.114.${++ipCounter % 250}` } }), env); return res.json(); };
    srv.write = async (key, id, base, profile) => (await worker.fetch(new Request(`https://api.example.test/api/v1/profiles/${id}`, { method: 'PUT', headers: { Origin: ORIGIN, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': `203.0.114.${++ipCounter % 250}` }, body: JSON.stringify({ baseVersion: base, schema: 2, profile }) }), env)).status;
    return srv;
  }
  function newDevice(srv, { names = ['Mia'], origin = ORIGIN, failKey = '', mem = { [Cloud.PREF_KEY]: JSON.stringify({ on: true }) } } = {}) {   // sync is OFF by default: most tests model a device where a parent already turned it on
    const ls = { getItem: k => (k in mem ? mem[k] : null), setItem(k, v) { if (k === failKey) throw new Error('quota'); mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
    const dev = { mem, ls, srv, origin };
    dev.load = () => {
      globalThis.localStorage = ls;
      delete require.cache[require.resolve(STORE_FILE)];
      dev.S = require(STORE_FILE);
      return dev.S;
    };
    dev.load();
    names.forEach(n => dev.S.addProfile(n, '🦊'));
    dev.cloud = (extra = {}) => Cloud.create({
      store: dev.S, storage: ls, fetch: srv.fetch, setTimeout: setT, clearTimeout: clearT, now: () => clock.t,
      isOnline: () => srv.online, onOnline: (fn) => srv.onlineHandlers.push(fn),
      origin: dev.origin, allowedOrigin: ORIGIN, apiBase: 'https://api.example.test', subtle: globalThis.crypto.subtle, pollMs: 0, ...extra
    });
    dev.state = () => JSON.parse(mem[Cloud.STATE_KEY] || 'null');
    return dev;
  }
  const profileId = (dev, name) => dev.S.getProfiles().find(p => p.name === name).id;
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const same = (a, b) => util.isDeepStrictEqual(plain(a), plain(b));

  // =========================================================================
  // 1. Registration + initial backup of existing local data
  // =========================================================================
  let srv = newCloudServer();
  let dev = newDevice(srv, { names: ['Mia', 'Leo'] });
  const mia = dev.S.getProfiles()[0];
  mia.totals.games = 7; mia.stickers.push('🐶'); mia.rewards.earned = 42; mia.trophies = { toddler: { completed: 3, correct: 3, streak: 2, best: 3, unlocked: ['bronze'] } };
  dev.S.save();
  const localBefore = dev.mem[LOCAL_KEY];
  let cloud = dev.cloud();
  cloud.start();
  ok(cloud.getStatus().enabled && !cloud.getStatus().registered && srv.calls.length === 0, 'start-up makes no network call and registers nothing yet');
  await advance(4000, cloud);
  ok(srv.calls.length === 0, 'nothing is sent during page start-up');
  await advance(2000, cloud);
  const regs = srv.calls.filter(c => c.method === 'POST' && c.path === '/api/v1/devices');
  ok(regs.length === 1, 'the device is registered once through POST /api/v1/devices');
  const st = dev.state();
  ok(KEY_RE.test(st.deviceKey), 'the device key from the Worker is stored on the device');
  ok(srv.DB.raw.prepare('SELECT COUNT(*) c FROM devices').get().c === 1, 'exactly one device exists in the cloud');
  ok(srv.puts().length === 2 && util.isDeepStrictEqual(srv.versions(), { [mia.id]: 1, [profileId(dev, 'Leo')]: 1 }), 'both existing local profiles were uploaded as new records (version 1)');
  const cloudMia = await srv.read(st.deviceKey, mia.id);
  ok(same(cloudMia.profile, dev.S.getProfile(mia.id)), 'the cloud copy equals the local profile (stickers, trophies, screen time, totals, settings)');
  ok(cloudMia.profile.rewards.earned === 42 && cloudMia.profile.stickers.includes('🐶') && cloudMia.profile.trophies.toddler.unlocked[0] === 'bronze', 'screen-time balance, stickers and trophies are in the backup');
  const status = cloud.getStatus();
  ok(status.registered && status.enabled && status.lastBackupAt > 0 && status.lastBackupAt <= clock.t && status.error === '', 'status: enabled, registered, last backup time set, no error');
  ok(dev.mem[LOCAL_KEY] === localBefore, 'existing local data is byte-for-byte unchanged by registration and backup');
  ok(!dev.mem[LOCAL_KEY].includes(st.deviceKey) && !dev.S.exportText().includes(st.deviceKey), 'the device key is not in the profile data or in exported backups');
  ok(!logs.some(l => l.includes(st.deviceKey)) && !JSON.stringify(status).includes(st.deviceKey), 'the device key is never logged or exposed in the status');
  ok(!srv.calls.some(c => c.method === 'GET' && c.path !== '/api/v1/version'), 'backup never downloads profile data on its own: only the small version check is read');

  // =========================================================================
  // 2. Existing device key reuse (a later visit) + no unnecessary uploads
  // =========================================================================
  srv.calls.length = 0;
  dev.load();
  cloud = dev.cloud();
  cloud.start();
  await advance(6000, cloud);
  ok(srv.puts().length === 0 && !srv.calls.some(c => c.method === 'POST') && srv.calls.every(c => c.path === '/api/v1/version'), 'a later visit reuses the key: no registration and no upload when nothing changed (only the version check)');
  ok(dev.state().deviceKey === st.deviceKey, 'the stored key is unchanged');

  // =========================================================================
  // 3. Automatic backup after changes: debounce, only changed profiles
  // =========================================================================
  const key = st.deviceKey;
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 40);
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 50);
  dev.S.addProfile('Zed', '🐼');
  await advance(2000, cloud);
  ok(srv.puts().length === 0 && cloud.getStatus().syncState === 'waiting', 'changes wait for the 3 s debounce period before uploading (status: waiting)');
  await advance(2000, cloud);
  ok(srv.puts().length === 2, 'several quick changes become one upload per changed profile (the unchanged profile is not re-uploaded)');
  ok(srv.versions()[mia.id] === 2 && srv.versions()[profileId(dev, 'Zed')] === 1 && srv.versions()[profileId(dev, 'Leo')] === 1, 'changed profile moved to version 2, new profile created, untouched profile still version 1');
  ok((await srv.read(key, mia.id)).profile.playzone.balloonBest === 50, 'the latest change is in the cloud');
  srv.calls.length = 0;
  for (let i = 0; i < 30; i++) { dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 51 + i); await advance(2000, cloud); }   // a change every 2 s for 60 s
  ok(srv.puts().length >= 1 && srv.puts().length <= 3, 'constant changes (e.g. while playing) still upload within the 30 s maximum wait, but not once per change');

  // =========================================================================
  // 4. Offline handling and retry
  // =========================================================================
  await advance(20000, cloud);
  srv.calls.length = 0;
  srv.online = false;
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 500);
  await advance(20000, cloud);
  ok(srv.calls.length === 0 && /offline/i.test(cloud.getStatus().error), 'offline: no request is attempted and the status says so');
  srv.online = true;
  srv.onlineHandlers.forEach(fn => fn());
  await advance(3000, cloud);
  ok(srv.puts().length === 1 && cloud.getStatus().error === '' && (await srv.read(key, mia.id)).profile.playzone.balloonBest === 500, 'back online: the waiting change is uploaded and the error clears');

  srv.calls.length = 0;
  srv.down = true;
  const lastOk = cloud.getStatus().lastBackupAt;
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 600);
  await advance(16000, cloud);
  ok(srv.puts().length === 1 && /could not reach/i.test(cloud.getStatus().error) && cloud.getStatus().lastBackupAt === lastOk, 'network failure: reported, last successful backup time unchanged');
  ok(dev.S.getProfile(mia.id).playzone.balloonBest === 600 && dev.S.save() === true, 'local data and saving are unaffected by the failed upload');
  await advance(10000, cloud);
  ok(srv.puts().length === 1, 'retries back off instead of hammering the cloud');
  await advance(15000, cloud);
  ok(srv.puts().length === 2, 'the upload is retried after the back-off');
  srv.down = false;
  await advance(70000, cloud);
  ok(srv.puts().length === 3 && cloud.getStatus().error === '' && (await srv.read(key, mia.id)).profile.playzone.balloonBest === 600, 'retry succeeds once the cloud is reachable again');

  // =========================================================================
  // 5. A lost reply is not a conflict (the cloud already holds exactly our data)
  // =========================================================================
  const v0 = srv.versions()[mia.id];
  srv.dropReplyOnce = true;
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 700);
  await advance(16000, cloud);
  ok(/could not reach/i.test(cloud.getStatus().error) && srv.versions()[mia.id] === v0 + 1, 'the upload reached the cloud but its reply was lost');
  await advance(40000, cloud);
  ok(cloud.getStatus().conflicts === 0 && cloud.getStatus().error === '' && srv.versions()[mia.id] === v0 + 1 && dev.state().profiles[mia.id].version === v0 + 1, 'the retry recognises its own earlier upload: no conflict, no duplicate version');

  // =========================================================================
  // 6. Version conflicts: never overwrite newer cloud data
  // =========================================================================
  const newer = (await srv.read(key, mia.id));
  newer.profile.totals.games = 99;                       // someone else saved a different Mia
  ok(await srv.write(key, mia.id, newer.version, newer.profile) === 200, 'setup: the cloud copy is changed by another client');
  const cloudVersion = srv.versions()[mia.id];
  const localMia = plain(dev.S.getProfile(mia.id));
  srv.calls.length = 0;
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 800);
  dev.S.recordPlayzone(dev.S.getProfile(profileId(dev, 'Leo')), 'balloon', 5);
  await advance(16000, cloud);
  const afterConflict = await srv.read(key, mia.id);
  ok(afterConflict.profile.totals.games === 99 && afterConflict.version === cloudVersion, 'the newer cloud data was NOT overwritten');
  ok(cloud.getStatus().conflicts === 1 && /both changed/i.test(cloud.getStatus().error), 'the conflict is reported in the status');
  ok(dev.S.getProfile(mia.id).totals.games === localMia.totals.games && dev.S.getProfile(mia.id).playzone.balloonBest === 800, 'local data is kept as it was (never replaced by cloud data)');
  ok((await srv.read(key, profileId(dev, 'Leo'))).profile.playzone.balloonBest === 5, 'other profiles keep backing up');
  srv.calls.length = 0;
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 900);
  await advance(16000, cloud);
  ok(srv.puts().length === 0, 'a profile with a conflict is not uploaded again');
  dev.load();
  cloud = dev.cloud(); cloud.start();
  ok(cloud.getStatus().conflicts === 1, 'the conflict is still reported after a restart');

  // Unexpected existing record when we have no version bookkeeping (first upload of a profile)
  srv = newCloudServer();
  dev = newDevice(srv, { names: ['Ann'] });
  cloud = dev.cloud(); cloud.start();
  await advance(6000, cloud);
  const annKey = dev.state().deviceKey, annId = dev.S.getProfiles()[0].id;
  const lost = dev.state(); lost.profiles = {}; dev.mem[Cloud.STATE_KEY] = JSON.stringify(lost);   // bookkeeping lost, key kept
  dev.load(); cloud = dev.cloud(); cloud.start();
  await advance(6000, cloud);
  ok(cloud.getStatus().conflicts === 0 && dev.state().profiles[annId].version === 1, 'bookkeeping lost but the cloud holds identical data: adopted quietly, nothing re-uploaded as new');
  const lost2 = dev.state(); lost2.profiles = {}; dev.mem[Cloud.STATE_KEY] = JSON.stringify(lost2);
  dev.load(); dev.S.getProfiles()[0].playzone.balloonBest = 77; dev.S.save();
  cloud = dev.cloud(); cloud.start();
  await advance(6000, cloud);
  ok(cloud.getStatus().conflicts === 1 && (await srv.read(annKey, annId)).profile.playzone.balloonBest === 0, 'an unexpected existing cloud record with different data is reported, not overwritten');
  ok(dev.S.getProfiles()[0].playzone.balloonBest === 77, 'and the local data stays untouched');

  // =========================================================================
  // 7. Safety: no profiles, unavailable cloud, rejected key, storage and origin limits
  // =========================================================================
  srv = newCloudServer();
  dev = newDevice(srv, { names: [] });
  cloud = dev.cloud(); cloud.start();
  await advance(30000, cloud);
  ok(srv.calls.length === 0 && !cloud.getStatus().registered, 'with no profiles nothing is registered or uploaded');

  dev = newDevice(srv, { names: ['Bo'], origin: 'http://localhost:8080' });
  cloud = dev.cloud(); cloud.start();
  await advance(30000, cloud);
  // Default allowlist (no allowedOrigin override): exactly the production and beta workers.dev addresses.
  const PROD_URL = 'https://math.jonchngau.workers.dev', BETA_URL = 'https://math-beta-math.jonchngau.workers.dev';
  const statusFor = (origin) => {
    const d = newDevice(newCloudServer(), { names: ['Bea'], origin });
    const c = Cloud.create({ store: d.S, storage: d.ls, fetch: d.srv.fetch, setTimeout: setT, clearTimeout: clearT, now: () => clock.t, origin, apiBase: 'https://api.example.test', subtle: globalThis.crypto.subtle });
    c.start();
    return c.getStatus();
  };
  ok(statusFor(PROD_URL).enabled, 'the production address is an accepted origin by default');
  ok(statusFor(BETA_URL).enabled, 'the math-beta-math address is an accepted origin by default');
  ['https://math-beta.jonchngau.workers.dev', 'http://math-beta-math.jonchngau.workers.dev', BETA_URL + '.evil.test', 'https://evil-math-beta-math.jonchngau.workers.dev', 'https://other.jonchngau.workers.dev'].forEach(o => {
    const st = statusFor(o);
    ok(!st.enabled && st.reason === 'origin', 'unsupported origin ' + o + ' keeps backup off');
  });
  ok(JSON.stringify(Cloud.APP_ORIGINS) === JSON.stringify([PROD_URL, BETA_URL]), 'APP_ORIGINS is exactly production + beta');
  const off = cloud.getStatus();
  ok(srv.calls.length === 0 && !off.enabled && off.reason === 'origin' && !dev.mem[Cloud.STATE_KEY], 'on any other web address (preview, localhost) backup is off and makes no request');

  dev = newDevice(srv, { names: ['Cy'], failKey: Cloud.STATE_KEY });
  cloud = dev.cloud(); cloud.start();
  await advance(30000, cloud);
  ok(srv.calls.length === 0 && cloud.getStatus().reason === 'storage' && dev.S.recordPlayzone(dev.S.getProfiles()[0], 'balloon', 3).saved === true, 'if the device key cannot be stored nothing is registered, and the game still saves');

  dev = newDevice(srv, { names: ['Di'] });
  cloud = dev.cloud(); cloud.start();
  await advance(6000, cloud);
  srv.DB.raw.exec('UPDATE devices SET revoked_at = 1');
  srv.calls.length = 0;
  dev.S.recordPlayzone(dev.S.getProfiles()[0], 'balloon', 9);
  await advance(16000, cloud);
  ok(cloud.getStatus().paused && /did not accept/i.test(cloud.getStatus().error) && !srv.calls.some(c => c.path === '/api/v1/devices'), 'a rejected key pauses backup and does not silently register a new device');
  dev.S.recordPlayzone(dev.S.getProfiles()[0], 'balloon', 10);
  await advance(60000, cloud);
  ok(srv.calls.length === 1, 'a paused backup makes no further requests');

  dev = newDevice(srv, { names: ['Ed'] });
  cloud = Cloud.create({ store: dev.S, storage: dev.ls, fetch: () => { throw new Error('boom'); }, setTimeout: setT, clearTimeout: clearT, now: () => clock.t, origin: ORIGIN, allowedOrigin: ORIGIN, subtle: globalThis.crypto.subtle });
  cloud.start();
  await advance(6000, cloud);
  ok(dev.S.recordPlayzone(dev.S.getProfiles()[0], 'balloon', 4).saved === true && /could not reach/i.test(cloud.getStatus().error), 'a throwing fetch is contained and reported');
  ok(unhandled === 0, 'no unhandled promise rejections anywhere');
  ok(!logs.some(l => /mqk_[A-Za-z0-9_-]{43}/.test(l)), 'no device key appears in any console output');

  // =========================================================================
  // 7a. Sync is OFF by default; status states; debounce and maximum wait; changes during an upload
  // =========================================================================
  {
    const sv = newCloudServer();
    const fresh = newDevice(sv, { names: ['Dee'], mem: {} });   // no saved preference
    const c = fresh.cloud(); c.start();
    await advance(60000, c);
    ok(c.getStatus().backupOn === false && !c.getStatus().enabled && c.getStatus().reason === 'user' && !c.getStatus().syncState, 'default: sync is OFF without a saved preference');
    fresh.S.recordPlayzone(fresh.S.getProfiles()[0], 'balloon', 9);
    c.checkNow(); await advance(60000, c);
    ok(sv.calls.length === 0 && !c.getStatus().registered && !fresh.state().deviceKey, 'default OFF: no device is registered and nothing is uploaded or checked');
    ok(fresh.mem[Cloud.PREF_KEY] === undefined, 'default OFF: nothing is written as a preference');
    const d2 = newDevice(sv, { names: ['Eve'], mem: { [Cloud.PREF_KEY]: '{"on":false}' } });
    const c2 = d2.cloud(); c2.start(); await advance(30000, c2);
    ok(c2.getStatus().backupOn === false && sv.calls.length === 0, 'a saved OFF choice stays OFF');
    ok(c.setEnabled(true).ok && JSON.parse(fresh.mem[Cloud.PREF_KEY]).on === true && c.getStatus().syncState === 'waiting', 'turning sync ON is explicit, is saved, and waits to sync');
    await advance(3000, c);
    ok(sv.calls.filter(x => x.method === 'POST').length === 1 && sv.puts().length === 1 && c.getStatus().syncState === 'synced', 'turning ON registers the device and uploads, then shows Synced');
    sv.calls.length = 0;
    ok(c.setEnabled(false).ok && c.getStatus().syncState === '', 'turning OFF stops sync');
    fresh.S.recordPlayzone(fresh.S.getProfiles()[0], 'balloon', 19);
    c.checkNow(); await advance(60000, c);
    ok(sv.calls.length === 0, 'OFF: no further uploads or update checks');
    ok(c.setEnabled(true).ok, 'ON again');
    await advance(3000, c);
    ok(sv.calls.filter(x => x.method === 'POST').length === 0 && sv.puts().length === 1, 'ON again reuses the same device key and uploads the change made while off');
  }
  {
    // status: waiting -> syncing -> synced / failed, and a change made during an upload is not lost
    const sv = newCloudServer();
    const d = newDevice(sv, { names: ['Gus'] });
    const miaId = d.S.getProfiles()[0].id;
    let release = null;
    let gate = null;
    const gated = async (url, init) => { if (gate) await gate; return sv.fetch(url, init); };
    const c = d.cloud({ fetch: gated }); c.start();
    await advance(6000, c);
    ok(c.getStatus().syncState === 'synced' && c.getStatus().pending === false, 'status: Synced after the first upload');
    d.S.recordPlayzone(d.S.getProfile(miaId), 'balloon', 10);
    ok(c.getStatus().syncState === 'waiting' && c.getStatus().pending === true, 'status: Waiting to sync after a change');
    gate = new Promise(r => { release = r; });
    const p = advance(3000, c);   // the 3 s wait ends and the upload starts, but the cloud is slow
    ok(c.getStatus().syncState === 'syncing' && c.getStatus().syncing === true && c.getStatus().pending === false, 'status: Syncing (not Waiting) while the request is in progress');
    d.S.recordPlayzone(d.S.getProfile(miaId), 'balloon', 20);   // a change during the upload
    release(); gate = null;
    await p;
    await advance(4000, c);
    ok((await sv.read(d.state().deviceKey, miaId)).profile.playzone.balloonBest === 20 && c.getStatus().syncState === 'synced', 'a change made during an upload is uploaded afterwards, not lost');
    {
      sv.down = true;
      d.S.recordPlayzone(d.S.getProfile(miaId), 'balloon', 30);
      await advance(3500, c);
      ok(c.getStatus().syncState === 'failed' && !c.getStatus().syncing, 'status: Sync failed when the cloud cannot be reached');
      sv.down = false;
    }
    await advance(40000, c);
    ok(c.getStatus().syncState === 'synced' && c.getStatus().error === '', 'status: back to Synced after the retry succeeds');

    // maximum wait and heartbeat-only saves
    sv.calls.length = 0;
    for (let i = 0; i < 12; i++) { d.S.recordPlayzone(d.S.getProfile(miaId), 'balloon', 100 + i); await advance(2000, c); }   // a change every 2 s for 24 s
    ok(sv.puts().length === 0, 'continuous changes inside the maximum wait do not upload one by one');
    await advance(6500, c);
    ok(sv.puts().length === 1, 'continuous changes upload once about 30 s after the first unsent change');
    await advance(3500, c);
    sv.calls.length = 0;
    const prof = d.S.getProfile(miaId);
    prof.playzone.session = { id: 's1', game: 'balloon', startedAt: 1, lastSeen: 1, usedMs: 0, status: 'active' };
    d.S.save();   // session start: a heartbeat-type save
    for (let i = 1; i <= 8; i++) { prof.playzone.session.usedMs = i * 5000; prof.playzone.session.lastSeen = i; d.S.save(); await advance(5000, c); }   // 40 s of heartbeats every 5 s
    ok(sv.puts().length >= 1 && sv.puts().length <= 2, 'Playzone heartbeats (every 5 s) upload at most about every 30 s, not on each save');
    prof.playzone.session = null; prof.totals.games += 1; d.S.save();
    sv.calls.length = 0;
    await advance(3500, c);
    ok(sv.puts().length === 1 && c.getStatus().syncState === 'synced', 'ending the session (a real change) uploads 3 s later');
    sv.calls.length = 0;
    d.S.save(); d.S.save();
    await advance(35000, c);
    ok(sv.puts().length === 0, 'saves that change nothing cause no upload request');
  }

  // =========================================================================
  // 7b. Backup On/Off and device key management (parent-only)
  // =========================================================================
  {
    const sv = newCloudServer();
    const parent = { on: false };
    const asParent = { isParentUnlocked: () => parent.on };
    const d = newDevice(sv, { names: ['Ann', 'Bo'] });
    const annId = profileId(d, 'Ann');
    const use = (dev) => { globalThis.localStorage = dev.ls; };   // store.js writes to the global localStorage: point it at the device being changed
    let c = d.cloud(asParent);
    c.start();
    ok(c.getStatus().backupOn === true && c.getStatus().enabled && JSON.parse(d.mem[Cloud.PREF_KEY]).on === true, 'a saved ON choice is kept');
    await advance(6000, c);
    const keyA = d.state().deviceKey;
    const posts = () => sv.calls.filter(x => x.method === 'POST').length;
    ok(KEY_RE.test(keyA) && sv.puts().length === 2, 'saved ON: the device registered and both profiles were backed up');

    const e = newDevice(sv, { names: ['Zoe'] });   // a second device = a second cloud data space
    const ce = e.cloud(); ce.start(); await advance(6000, ce);
    const keyB = e.state().deviceKey;
    const zoeId = profileId(e, 'Zoe');

    // OFF stops uploads; nothing is deleted or re-registered
    const lastOk = c.getStatus().lastBackupAt;
    const annCloud = JSON.stringify(await sv.read(keyA, annId));
    ok(c.setEnabled(false).ok && !c.getStatus().enabled && c.getStatus().backupOn === false && c.getStatus().reason === 'user', 'OFF: status shows backup off');
    sv.calls.length = 0;
    use(d);
    d.S.recordPlayzone(d.S.getProfile(annId), 'balloon', 77);
    await advance(300000, c);
    ok(sv.calls.length === 0 && c.getStatus().lastBackupAt === lastOk && !c.getStatus().pending, 'OFF: no request at all, last successful backup time kept');
    ok(d.state().deviceKey === keyA && JSON.stringify(await sv.read(keyA, annId)) === annCloud && d.S.getProfile(annId).playzone.balloonBest === 77, 'OFF: device key, cloud data and local data are all kept');

    // the choice survives a restart; ON resumes with the same key
    d.load(); c = d.cloud(asParent); c.start();
    ok(c.getStatus().backupOn === false, 'the OFF choice is remembered after a restart');
    await advance(30000, c);
    ok(sv.calls.length === 0, 'restarted while OFF: still no request');
    sv.calls.length = 0;
    ok(c.setEnabled(true).ok && c.getStatus().enabled, 'ON again');
    await advance(3000, c);
    ok(sv.puts().length === 1 && (await sv.read(keyA, annId)).profile.playzone.balloonBest === 77, 'ON resumes: the change made while off is uploaded');
    ok(posts() === 0 && d.state().deviceKey === keyA, 'ON does not register the device again: same key');

    // the choice is only changed when it can be saved
    const f = newDevice(sv, { names: ['Fy'], failKey: Cloud.PREF_KEY });
    const fc = f.cloud(); fc.start();
    ok(fc.setEnabled(false).ok === false && fc.getStatus().backupOn === true, 'if the browser cannot save the choice, it is reported and nothing changes');

    // OFF while an upload is on the wire: that upload finishes, nothing new starts
    {
      const s2 = newCloudServer();
      const g = newDevice(s2, { names: ['P1', 'P2'] });
      let holding = true, started = false, release;
      const held = new Promise(r => { release = r; });
      const gated = async (u, i) => { if (i.method === 'PUT' && holding) { holding = false; started = true; await held; } return s2.fetch(u, i); };
      const gc = g.cloud({ fetch: gated }); gc.start();
      const adv = advance(6000, gc);
      for (let i = 0; i < 500 && !started; i++) await new Promise(r => setImmediate(r));
      ok(started, 'an upload is on the wire');
      gc.setEnabled(false);
      release();
      await adv; await gc.idle();
      ok(s2.puts().length === 1 && Object.keys(g.state().profiles).length === 1 && gc.getStatus().lastBackupAt > 0, 'OFF during an upload: it finishes and is recorded; the next profile is not sent');
      gc.setEnabled(true);
      await advance(3000, gc);
      ok(s2.puts().length === 2 && Object.keys(s2.versions()).length === 2, 'ON resumes with the profile that was not sent');
    }

    // parent verification is required for every key control
    sv.calls.length = 0;
    const stateBefore = d.mem[Cloud.STATE_KEY];
    const denied = [c.revealKey(), await c.checkKey(keyB), await c.connectKey(keyB, { confirmed: true })];
    ok(denied.every(r => r.ok === false && r.error === 'parent') && !JSON.stringify(denied).includes('mqk_'), 'without parent verification the key is not shown and cannot be checked or changed');
    ok(sv.calls.length === 0 && d.mem[Cloud.STATE_KEY] === stateBefore, 'without parent verification there is no request and nothing changes');
    parent.on = true;
    ok(c.revealKey().key === keyA, 'with parent verification the current key can be viewed');

    // invalid keys are rejected and change nothing
    const localBefore = d.mem[LOCAL_KEY];
    const unknown = 'mqk_' + 'A'.repeat(43);
    sv.calls.length = 0;
    ok((await c.checkKey('not-a-key')).error === 'invalid' && (await c.checkKey('  ')).error === 'invalid' && (await c.checkKey(keyA)).error === 'same' && sv.calls.length === 0, 'malformed or current keys are rejected without asking the cloud');
    ok((await c.checkKey(unknown)).error === 'rejected' && (await c.connectKey(unknown, { confirmed: true })).error === 'rejected', 'a well-formed key the cloud does not know is rejected');
    ok(sv.calls.every(x => x.method === 'GET' && x.path === '/api/v1/version') && d.mem[Cloud.STATE_KEY] === stateBefore && d.mem[LOCAL_KEY] === localBefore && c.getStatus().backupOn, 'rejected key: only read-only checks were sent; key, settings and local data are unchanged');

    // cancelling (a check, or no confirmation) changes nothing
    const checked = await c.checkKey(keyB);
    ok(checked.ok === true && checked.profiles === 1, 'a valid key is accepted by the check (read-only)');
    ok((await c.connectKey(keyB)).error === 'confirm' && (await c.connectKey(keyB, { confirmed: false })).error === 'confirm', 'switching needs explicit confirmation');
    ok(d.mem[Cloud.STATE_KEY] === stateBefore && d.mem[LOCAL_KEY] === localBefore && sv.puts().length === 0 && c.getStatus().backupOn, 'cancelled: key, bookkeeping, settings and local data are unchanged');

    // successful switch: local data kept, nothing uploaded automatically
    const zoeCloud = JSON.stringify(await sv.read(keyB, zoeId));
    const annCloud2 = JSON.stringify(await sv.read(keyA, annId));
    const sw = await c.connectKey(keyB, { confirmed: true });
    ok(sw.ok === true && d.state().deviceKey === keyB && c.revealKey().key === keyB, 'the key is changed only after the cloud accepted it');
    ok(d.mem[LOCAL_KEY] === localBefore && d.S.getProfiles().length === 2, 'switching keeps all local data exactly as it was');
    ok(c.getStatus().backupOn === false && !c.getStatus().enabled && Object.keys(d.state().profiles).length === 0 && d.state().lastBackupAt === 0, 'after switching, backup is off and the old cloud versions are forgotten');
    sv.calls.length = 0;
    use(d);
    d.S.recordPlayzone(d.S.getProfile(annId), 'balloon', 99);
    await advance(300000, c);
    ok(sv.calls.length === 0, 'nothing is uploaded to the new cloud space automatically');
    ok(JSON.stringify(await sv.read(keyB, zoeId)) === zoeCloud && (await sv.read(keyB, annId)).error === 'profile_not_found' && JSON.stringify(await sv.read(keyA, annId)) === annCloud2, 'both cloud spaces are untouched by switching');
    c.setEnabled(true);
    await advance(3000, c);
    ok(sv.puts().length === 2 && (await sv.read(keyB, annId)).profile.playzone.balloonBest === 99 && posts() === 0, 'only when a parent turns backup on do profiles go to the new space (no new registration)');
    ok(JSON.stringify(await sv.read(keyA, annId)) === annCloud2 && JSON.stringify(await sv.read(keyB, zoeId)) === zoeCloud, 'the old space and the other device\'s data were not changed');

    // a key that cannot be saved is not switched to
    const flaky = { ...d.ls, fail: false, setItem(k, v) { if (flaky.fail && k === Cloud.STATE_KEY) throw new Error('quota'); return d.ls.setItem(k, v); } };
    const fl = d.cloud({ storage: flaky, isParentUnlocked: () => true }); fl.start();
    fl.setEnabled(true);
    flaky.fail = true;
    const keep = d.mem[Cloud.STATE_KEY];
    ok((await fl.connectKey(keyA, { confirmed: true })).error === 'storage' && d.mem[Cloud.STATE_KEY] === keep && fl.getStatus().backupOn === true, 'if the new key cannot be saved nothing changes and backup stays as it was');

    // an API that cannot check keys fails safely
    const u = newDevice(sv, { names: ['Uma'] });
    const cases = [
      ['404', async () => new Response('{"error":"not_found"}', { status: 404 }), 'unsupported'],
      ['unknown shape', async () => new Response('{}', { status: 200 }), 'unsupported'],
      ['500', async () => new Response('{}', { status: 500 }), 'server'],
      ['network error', async () => { throw new TypeError('Failed to fetch'); }, 'network'],
      ['offline', async () => { throw new Error('must not be called'); }, 'offline']
    ];
    for (const [label, impl, expected] of cases) {
      const uc = u.cloud({ fetch: impl, isOnline: () => label !== 'offline', isParentUnlocked: () => true }); uc.start();
      const before = u.mem[Cloud.STATE_KEY], uLocal = u.mem[LOCAL_KEY];
      const a = await uc.checkKey(keyB), b = await uc.connectKey(keyB, { confirmed: true });
      ok(a.error === expected && b.error === expected && u.mem[Cloud.STATE_KEY] === before && u.mem[LOCAL_KEY] === uLocal && uc.getStatus().backupOn, `unsupported/failed key check (${label}): reported, nothing changed`);
    }
    ok(unhandled === 0, 'no unhandled promise rejections in the key controls');
  }

  // =========================================================================
  // 8. Parent Area settings: Cloud backup status block (jsdom, real page)
  // =========================================================================
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
  async function pageWith(prepare) {
    const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    prepare(w);
    ['questions.js', 'trophies.js', 'learning.js', 'parent.js', 'report.js', 'store.js', 'audio.js', 'menus.js', 'game.js'].forEach(f => w.eval(fs.readFileSync(path.join(PUBLIC, f), 'utf8')));
    return { w, d: w.document, $: (id) => w.document.getElementById(id), close: () => w.close() };
  }
  let page = await pageWith(w => w.eval(fs.readFileSync(path.join(PUBLIC, 'cloud.js'), 'utf8')));   // the real module on localhost: off
  page.$('settingsButton').click();
  ok(page.$('cloudEnabled').textContent.startsWith('Off') && page.$('cloudDevice').textContent === 'Not registered' && page.$('cloudLast').textContent === 'Never' && page.$('cloudError').textContent === 'None', 'Settings shows backup off, not registered, never backed up, no error (real module, not on the game website)');
  page.close();
  let current = { enabled: true, paused: false, reason: '', registered: true, lastBackupAt: Date.UTC(2026, 11, 6, 3, 4, 5), error: 'Could not reach the cloud. Will try again soon.', conflicts: 0, pending: false };
  let notify = null;
  page = await pageWith(w => { w.MQCloud = { getStatus: () => current, onStatus: (fn) => { notify = fn; } }; });
  page.$('settingsButton').click();
  ok(page.$('cloudEnabled').textContent === 'On' && page.$('cloudDevice').textContent === 'Registered', 'Settings shows backup on and the device registered');
  ok(page.$('cloudLast').textContent.includes('2026') && page.$('cloudError').textContent === current.error, 'Settings shows the last successful backup time and the last error');
  current = { ...current, paused: true, error: '' };
  notify();
  ok(page.$('cloudEnabled').textContent === 'On (paused)' && page.$('cloudError').textContent === 'None', 'the status block updates live when the status changes');
  ok(!/mqk_/.test(page.$('cloudStatus').textContent) && !page.$('cloudStatus').querySelector('input, textarea'), 'the device key is not shown');
  page.close();

  // ---- Settings: backup switch and parent-only key controls (fake MQCloud, real MQParent) ----
  {
    const { solveParent } = require('./parent-solver');
    const OWN = 'mqk_' + 'C'.repeat(43), NEW = 'mqk_' + 'B'.repeat(43);
    const calls = [];
    let on = true, pw = null, checkResult = { ok: true, key: NEW, profiles: 2 };
    const fake = {
      getStatus: () => ({ enabled: on, backupOn: on, paused: false, reason: on ? '' : 'user', registered: true, lastBackupAt: 0, error: '', conflicts: 0, pending: false }),
      onStatus: () => {}, onUpdates: () => {}, getUpdates: () => [], declineUpdates: () => ({ ok: true }),
      listRemote: async () => ({ ok: true, profiles: [] }),
      setEnabled: (v) => { calls.push('set:' + v); on = v; return { ok: true }; },
      revealKey: () => { calls.push('reveal'); return pw.MQParent.isUnlocked() ? { ok: true, key: OWN } : { ok: false, error: 'parent' }; },
      checkKey: async (k) => { calls.push('check:' + k); return checkResult; },
      connectKey: async (k, o) => { calls.push('connect:' + k + ':' + (o && o.confirmed)); return { ok: true, profiles: 2 }; }
    };
    page = await pageWith(w => { pw = w; w.MQCloud = fake; });
    const $$ = page.$;
    const tick = () => new Promise(r => pw.setTimeout(r, 0));
    const unlock = () => { $$('cloudParentAnswer').value = solveParent($$('cloudParentChallenge').textContent); [...$$('cloudParent').querySelectorAll('button')].find(b => b.textContent === 'Unlock').click(); };
    const flow = async (button, key) => { $$(button).click(); unlock(); if (key) { $$('cloudKeyInput').value = key; $$('cloudCheckButton').click(); await tick(); } };
    $$('settingsButton').click();

    ok($$('cloudToggle').textContent === 'Turn off sync' && $$('cloudToggle').getAttribute('aria-checked') === 'true', 'Settings: the switch shows a saved ON choice');
    $$('cloudToggle').click();
    ok(calls.join() === 'set:false' && $$('cloudToggle').textContent === 'Turn on sync' && $$('cloudToggle').getAttribute('aria-checked') === 'false' && $$('cloudEnabled').textContent.startsWith('Off'), 'the switch turns backup off and the status shows it');
    $$('cloudToggle').click();
    ok(on === true && $$('cloudToggle').textContent === 'Turn off sync', 'the switch turns backup on again');

    $$('cloudShowKeyButton').click();
    ok(!$$('cloudParent').classList.contains('hidden') && !!$$('cloudParentChallenge') && !calls.includes('reveal') && !$$('settingsModal').textContent.includes(OWN), 'Show key: the parent question comes first and the key is not revealed');
    unlock();
    ok($$('cloudKeyText') && $$('cloudKeyText').value === OWN && pw.MQParent.isUnlocked() === false, 'after the right answer the key is shown (and the parent lock closes again)');
    $$('cloudCancelButton').click();
    ok($$('cloudKeyText') === null && $$('cloudParent').classList.contains('hidden'), 'closing the key view removes the key from the page');

    await flow('cloudConnectButton', NEW);
    ok(/different cloud data space/.test($$('cloudParent').textContent) && /stays exactly as it is/.test($$('cloudParent').textContent) && /Nothing is uploaded/.test($$('cloudParent').textContent), 'Use another key: the confirmation explains the change and that local data is kept');
    ok(calls.includes('check:' + NEW) && !calls.some(c => c.startsWith('connect')), 'the key is checked but not switched before confirmation');
    $$('cloudCancelButton').click();
    ok(!calls.some(c => c.startsWith('connect')) && $$('cloudParent').classList.contains('hidden') && pw.MQParent.isUnlocked() === false, 'Cancel: nothing was switched and the parent lock is closed');

    checkResult = { ok: false, error: 'rejected' };
    await flow('cloudConnectButton', NEW);
    ok(/did not accept/.test($$('cloudConnectMessage').textContent) && !$$('cloudSwitchConfirmButton') && !calls.some(c => c.startsWith('connect')), 'a rejected key shows an error, offers no switch and changes nothing');
    $$('cloudCancelButton').click();

    checkResult = { ok: true, key: NEW, profiles: 2 };
    await flow('cloudConnectButton', NEW);
    $$('cloudSwitchConfirmButton').click();
    await tick();
    ok(calls[calls.length - 1] === 'connect:' + NEW + ':true' && /backup is off/i.test($$('cloudKeyMessage').textContent) && $$('cloudParent').classList.contains('hidden') && pw.MQParent.isUnlocked() === false, 'confirming switches with explicit confirmation, says backup is off, and locks the parent area again');

    $$('cloudShowKeyButton').click(); unlock();
    $$('settingsClose').click();
    ok($$('cloudKeyText') === null && pw.MQParent.isUnlocked() === false, 'closing Settings hides the key and locks the parent area');
    page.close();
  }

  // =========================================================================
  // Two-way sync: connect + selective restore, update detection, Not now, conflicts, offline, game, invalid data
  // =========================================================================
  {
    const MQ_PARENT = { on: true };
    globalThis.MQParent = { isUnlocked: () => MQ_PARENT.on };   // store.applyBackup is parent-only
    const game = { active: false };
    const visibleHandlers = [];
    const opts = () => ({ isParentUnlocked: () => MQ_PARENT.on, isGameActive: () => game.active, onVisible: (fn) => visibleHandlers.push(fn) });
    const sv = newCloudServer();
    const secret = [];
    const use = (d) => { globalThis.localStorage = d.ls; };   // store.js writes to the global localStorage: point it at the device being changed

    // --- Device A: the original device, uploads two profiles ---
    const A = newDevice(sv, { names: ['Mia', 'Leo'] });
    const miaId = profileId(A, 'Mia'), leoId = profileId(A, 'Leo');
    const miaA = A.S.getProfile(miaId);
    miaA.totals.games = 3; miaA.stickers.push('🐶'); miaA.rewards.earned = 20; miaA.trophies = { toddler: { completed: 2, correct: 2, streak: 1, best: 2, unlocked: ['bronze'] } };
    A.S.save();
    const cA = A.cloud(opts()); cA.start();
    await advance(6000, cA);
    const keyA = A.state().deviceKey; secret.push(keyA);
    ok(sv.puts().length === 2 && sv.versions()[miaId] === 1, 'sync: device A uploaded both profiles (version 1)');

    // --- Device B: has its own profiles (one with the same NAME as a cloud profile) and connects with A's key ---
    const B = newDevice(sv, { names: ['Zoe', 'Mia'] });
    const zoeId = profileId(B, 'Zoe'), miaBLocalId = profileId(B, 'Mia');
    const zoeBefore = JSON.stringify(B.S.getProfile(zoeId));
    let cB = B.cloud(opts()); cB.start();
    MQ_PARENT.on = false;
    ok((await cB.listRemote()).error === 'parent' && (await cB.restore([miaId], { confirmed: true })).error === 'parent', 'connect/restore need a verified parent');
    MQ_PARENT.on = true;
    ok((await cB.connectKey(keyA, { confirmed: true })).ok === true, 'device B connects to the existing cloud key');
    const list = await cB.listRemote();
    const lMia = list.profiles.find(p => p.id === miaId), lLeo = list.profiles.find(p => p.id === leoId);
    ok(list.ok && list.profiles.length === 2 && lMia.kind === 'new' && !lMia.localExists && lMia.sameName === true && lMia.name === 'Mia' && lLeo.sameName === false, 'initial connection lists the cloud profiles and flags the duplicate NAME (different id)');
    ok(sv.puts().length === 2 && cB.getStatus().backupOn === false, 'connecting uploads nothing and leaves backup off');

    ok((await cB.restore([miaId])).error === 'confirm' && B.S.getProfiles().length === 2, 'restore needs explicit confirmation');
    game.active = true;
    ok((await cB.restore([miaId], { confirmed: true })).error === 'game' && B.S.getProfiles().length === 2, 'restore is refused during an active game, nothing changes');
    game.active = false;
    const got = await cB.restore([miaId], { confirmed: true });
    const restored = B.S.getProfiles().find(p => p.id === miaId);
    ok(got.ok && got.restored === 1 && got.renamed === 1 && restored && restored.name !== 'Mia' && /^Mia \(2\)$/.test(restored.name), 'selective restore adds the chosen profile; the duplicate name is renamed safely');
    ok(B.S.getProfiles().length === 3 && !B.S.getProfile(leoId) && JSON.stringify(B.S.getProfile(zoeId)) === zoeBefore && B.S.getProfile(miaBLocalId).name === 'Mia', 'unselected cloud profiles are not added and unrelated local profiles are untouched');
    ok(restored.totals.games === 3 && restored.stickers.includes('🐶') && restored.rewards.earned === 20 && restored.trophies.toddler.unlocked[0] === 'bronze', 'restored profile is complete: progress, stickers, trophies and rewards');
    ok(B.state().profiles[miaId] && B.state().profiles[miaId].version === 1 && !B.state().profiles[leoId], 'bookkeeping holds the cloud version for the restored profile only');
    cB.declineUpdates([leoId]);
    ok(B.state().declined[leoId] === 1, 'a skipped cloud profile is remembered as declined at its version');

    // turning backup on uploads Zoe + the local Mia but NOT the restored profile (no false change)
    sv.calls.length = 0;
    cB.setEnabled(true);
    await advance(6000, cB);
    ok(sv.puts().length === 2 && !sv.puts().some(c => c.path.endsWith(miaId)) && sv.versions()[miaId] === 1, 'restored data is not uploaded again (no unnecessary upload, no false conflict)');
    ok(!(B.state().conflicts && Object.keys(B.state().conflicts).length), 'no conflicts after restore');

    // same-id replacement needs explicit confirmation
    restored.totals.games = 3;
    const noReplace = await cB.restore([miaId], { confirmed: true });
    ok(noReplace.error === 'replace' && noReplace.ids[0] === miaId, 'replacing a profile with the same id needs explicit confirmation');
    const withReplace = await cB.restore([miaId], { confirmed: true, replaceIds: [miaId] });
    ok(withReplace.ok && withReplace.replaced === 1 && B.S.getProfiles().filter(p => p.id === miaId).length === 1 && B.S.getProfiles().length === 3, 'confirmed replacement replaces exactly that profile (no duplicate ids)');

    // --- Device A uploads an update; device B notices it on START-UP, downloads only when asked ---
    use(A);
    const aMia = A.S.getProfile(miaId);
    A.S.recordPlayzone(aMia, 'balloon', 55); aMia.totals.games = 9; A.S.save();
    await advance(16000, cA);
    ok(sv.versions()[miaId] === 2, 'device A uploaded the new version (2)');
    B.load();
    cB = B.cloud(opts());
    const seen = [];
    cB.onUpdates(list2 => seen.push(list2.map(u => `${u.id}:${u.kind}:${u.declined}`).join()));
    sv.calls.length = 0;
    cB.start();
    ok(sv.calls.length === 0, 'nothing is requested during start-up itself');
    await advance(6000, cB);
    ok(sv.calls.some(c => c.path === '/api/v1/version') && !sv.calls.some(c => c.method === 'GET' && /\/profiles\/[^/]+$/.test(c.path)), 'start-up check uses GET /api/v1/version; no individual profile is downloaded');
    const ups = cB.getUpdates().filter(u => u.id === miaId);
    ok(ups.length === 1 && ups[0].kind === 'update' && ups[0].version === 2 && ups[0].declined === false && seen.length === 1, 'the update is detected and listed with its profile (listeners notified once)');
    ok(B.S.getProfile(miaId).totals.games === 3, 'detecting an update does not change local data');

    // Not now: data preserved, no repeated prompt for the same version, a newer version prompts again
    const miaUpdate = () => cB.getUpdates().find(u => u.id === miaId);
    ok(cB.declineUpdates([miaId]).ok === true && miaUpdate().declined === true && cB.getStatus().newUpdates === 0, 'Not now hides the prompt but keeps the update available in the Parent Area list');
    const before = JSON.stringify(B.S.getProfiles()), seenBefore = seen.length;
    cB.checkNow(); await advance(3000, cB);
    cB.checkNow(); await advance(3000, cB);
    ok(cB.getUpdates().every(u => u.declined) && JSON.stringify(B.S.getProfiles()) === before && seen.length === seenBefore, 'repeated checks do not prompt again for the declined version and keep local data');
    B.load(); cB = B.cloud(opts()); cB.start(); await advance(6000, cB);
    ok(miaUpdate().declined === true, 'the decline survives a restart');
    use(A); A.S.recordPlayzone(A.S.getProfile(miaId), 'balloon', 70); A.S.save();
    await advance(16000, cA);
    cB.checkNow(); await advance(3000, cB);
    ok(sv.versions()[miaId] === 3 && miaUpdate().version === 3 && miaUpdate().declined === false && cB.getStatus().newUpdates === 1, 'a later cloud version prompts again');

    // download + bookkeeping
    sv.calls.length = 0; use(B);
    const dl = await cB.restore([miaId], { confirmed: true, replaceIds: [miaId] });
    ok(dl.ok && B.S.getProfile(miaId).totals.games === 9 && B.S.getProfile(miaId).playzone.balloonBest === 70, 'Download updates restores the newest cloud data');
    ok(B.state().profiles[miaId].version === 3 && !miaUpdate() && !B.state().declined[miaId], 'versions are recorded and the update is no longer pending after download');
    await advance(60000, cB);
    ok(sv.puts().length === 0, 'the downloaded data is not uploaded back');

    // --- Concurrent edits -> conflict, never a silent overwrite ---
    use(A); A.S.recordPlayzone(A.S.getProfile(miaId), 'balloon', 90); A.S.save();
    use(B); B.S.getProfile(miaId).totals.games = 50; B.S.save();
    await advance(16000, cA);
    const cloudAfterA = JSON.stringify(await sv.read(keyA, miaId));
    cB.checkNow(); await advance(20000, cB);
    ok(JSON.stringify(await sv.read(keyA, miaId)) === cloudAfterA, 'concurrent edit: the cloud copy was not overwritten by device B');
    ok(B.S.getProfile(miaId).totals.games === 50 && B.S.getProfile(miaId).playzone.balloonBest === 70, 'concurrent edit: local data was not overwritten either');
    ok(cB.getUpdates().some(u => u.id === miaId && u.kind === 'conflict') && cB.getStatus().conflicts === 1 && /both changed/.test(cB.getStatus().error), 'concurrent edit is reported as a conflict for the parent');
    ok((await cB.keepLocal(miaId, {})).error === 'confirm', 'keeping local data needs confirmation');
    const kept = await cB.keepLocal(miaId, { confirmed: true });
    const afterKeep = await sv.read(keyA, miaId);
    ok(kept.ok && afterKeep.profile.totals.games === 50 && afterKeep.version === sv.versions()[miaId] && cB.getStatus().conflicts === 0 && !miaUpdate(), 'conflict -> keep this device: cloud replaced on purpose, conflict cleared');
    // second conflict resolved the other way (use cloud data)
    cA.checkNow(); await advance(3000, cA);
    ok(cA.getUpdates().some(u => u.id === miaId && u.kind === 'update'), 'device A sees device B\'s kept data as an update');
    use(A);
    ok((await cA.restore([miaId], { confirmed: true, replaceIds: [miaId] })).ok && A.S.getProfile(miaId).totals.games === 50, 'device A downloads device B\'s data the same way (two-way)');
    A.S.getProfile(miaId).totals.games = 70; A.S.save();
    use(B); B.S.getProfile(miaId).totals.games = 60; B.S.save();
    await advance(16000, cA);
    cB.checkNow(); await advance(20000, cB);
    ok(cB.getUpdates().some(u => u.id === miaId && u.kind === 'conflict'), 'a second concurrent edit is a conflict again');
    const useCloud = await cB.restore([miaId], { confirmed: true, replaceIds: [miaId] });
    ok(useCloud.ok && B.S.getProfile(miaId).totals.games === 70 && cB.getStatus().conflicts === 0, 'conflict -> use cloud data: local replaced after explicit choice');
    await advance(60000, cB);
    ok((await sv.read(keyA, miaId)).profile.totals.games === 70 && B.state().profiles[miaId].version === sv.versions()[miaId], 'after the choice the cloud still holds the chosen data (no stray upload of old data)');

    // --- Offline / retry ---
    use(A); A.S.getProfile(leoId).totals.games = 4; A.S.save(); await advance(16000, cA); use(B);
    {
      sv.down = true;
      cB.checkNow(); await advance(5000, cB);
      ok(/Could not reach/.test(cB.getStatus().error) && B.S.getProfiles().length === 3, 'network error: friendly status, local data and app unaffected');
      sv.down = false;
      await advance(40000, cB);
      ok(cB.getStatus().error === '' && cB.getUpdates().some(u => u.id === leoId && u.kind === 'new'), 'network error: the check is retried automatically and succeeds');
    }
    sv.online = false; sv.calls.length = 0;
    cB.checkNow(); await advance(5000, cB);
    ok(sv.calls.length === 0 && /offline/i.test(cB.getStatus().error), 'offline: no request is sent');
    sv.online = true; sv.onlineHandlers.forEach(fn => fn());
    await advance(5000, cB);
    ok(sv.calls.some(c => c.path === '/api/v1/version'), 'coming back online triggers a check');
    sv.calls.length = 0; clock.t += 60000;
    visibleHandlers.forEach(fn => fn()); await advance(3000, cB);
    ok(sv.calls.some(c => c.path === '/api/v1/version'), 'the app becoming visible triggers a check');
    sv.calls.length = 0; visibleHandlers.forEach(fn => fn()); await advance(3000, cB);
    ok(sv.calls.length === 0, 'visibility checks are rate-limited (not repeated within 30 s)');
    const P = newDevice(sv, { names: ['Pia'] }); const cP = P.cloud({ ...opts(), pollMs: 60000 }); cP.start();
    await advance(6000, cP); sv.calls.length = 0; await advance(130000, cP);
    ok(sv.calls.filter(c => c.path === '/api/v1/version').length >= 2, 'periodic polling checks the version');
    use(B);

    // --- Leo: a cloud profile never restored; invalid data, schema, interrupted restore, storage failure ---
    let corrupt = '';
    const dropSecond = { on: false, n: 0 };
    const wrapped = async (url, init) => {
      const r = await sv.fetch(url, init);
      if (init.method === 'GET' && /\/profiles\/[^/]+$/.test(url)) {
        if (dropSecond.on && ++dropSecond.n === 2) throw new TypeError('connection lost');
        if (corrupt) { const j = await r.json(); j.profile.name = ''; j.profile.history = 'broken'; return new Response(JSON.stringify(j), { status: 200 }); }
      }
      return r;
    };
    B.load(); cB = B.cloud({ ...opts(), fetch: wrapped }); cB.start();
    const snapBefore = JSON.stringify(B.S.getProfiles()), stateBefore = B.mem[Cloud.STATE_KEY];
    corrupt = '1';
    const bad = await cB.restore([leoId], { confirmed: true });
    ok(bad.ok === false && bad.error === 'bad_data' && JSON.stringify(B.S.getProfiles()) === snapBefore && B.mem[Cloud.STATE_KEY] === stateBefore, 'invalid cloud data is rejected: nothing changed locally, bookkeeping unchanged');
    corrupt = '';
    sv.DB.raw.prepare('UPDATE profiles SET schema_version = 999 WHERE id = ?').run(leoId);
    const newer = await cB.restore([leoId], { confirmed: true });
    ok(newer.error === 'schema' && JSON.stringify(B.S.getProfiles()) === snapBefore, 'cloud data from a newer game version is refused');
    sv.DB.raw.prepare('UPDATE profiles SET schema_version = 2 WHERE id = ?').run(leoId);
    dropSecond.on = true; dropSecond.n = 0;
    const half = await cB.restore([leoId, miaId], { confirmed: true, replaceIds: [miaId] });
    dropSecond.on = false;
    ok(half.ok === false && half.error === 'network' && JSON.stringify(B.S.getProfiles()) === snapBefore && B.mem[Cloud.STATE_KEY] === stateBefore, 'interrupted download: all-or-nothing, no partial restore and no bookkeeping change');
    const realSet = B.ls.setItem;
    B.ls.setItem = (k, v) => { if (k === LOCAL_KEY) throw new Error('quota'); return realSet(k, v); };
    const quota = await cB.restore([leoId], { confirmed: true });
    B.ls.setItem = realSet;
    ok(quota.ok === false && quota.error === 'storage' && JSON.stringify(B.S.getProfiles()) === snapBefore && B.mem[Cloud.STATE_KEY] === stateBefore, 'a failed local save restores nothing and leaves bookkeeping untouched');
    ok((await cB.restore([leoId], { confirmed: true })).ok && B.S.getProfile(leoId).totals.games === 4 && B.state().profiles[leoId].version === sv.versions()[leoId], 'after the failures the same restore succeeds (retry is safe)');
    sv.DB.raw.prepare('DELETE FROM profile_data WHERE profile_id = ? AND section = ?').run(leoId, 'rewards');
    ok((await cB.restore([leoId], { confirmed: true, replaceIds: [leoId] })).error === 'missing', 'a cloud profile with missing data is reported as unavailable');
    ok(!logs.some(l => secret.some(k => l.includes(k))) && !JSON.stringify(cB.getStatus()).includes(keyA) && !JSON.stringify(cB.getUpdates()).includes(keyA), 'device keys never appear in logs, status or the updates list');
    ok(unhandled === 0, 'sync raised no unhandled promise rejections');
  }

  // ---- Update now (applyUpdates): ordinary updates need no parent; conflicts, local changes and games are protected ----
  {
    globalThis.MQParent = { isUnlocked: () => false };   // no parent verified: the ordinary update must still work
    const game = { active: false };
    const sv = newCloudServer();
    const o = () => ({ isGameActive: () => game.active, isParentUnlocked: () => parentOn.v });
    const parentOn = { v: false };
    const use = (d) => { globalThis.localStorage = d.ls; };
    const A = newDevice(sv, { names: ['Mia'] });
    const miaId = profileId(A, 'Mia');
    const cA = A.cloud(o()); cA.start(); await advance(6000, cA);
    const keyA = A.state().deviceKey;
    const B = newDevice(sv, { names: ['Zed'], mem: {} });
    parentOn.v = true; globalThis.MQParent = { isUnlocked: () => true };
    const cB = B.cloud(o()); cB.start();
    ok((await cB.connectKey(keyA, { confirmed: true })).ok && cB.getStatus().backupOn === false, 'connecting a key does not turn sync on');
    ok(cB.setEnabled(true).ok, 'sync is turned on explicitly');
    await advance(6000, cB);
    parentOn.v = false; globalThis.MQParent = { isUnlocked: () => false };
    const upd = () => cB.getUpdates().find(u => u.id === miaId);
    ok(upd() && upd().kind === 'new', 'B sees the profile from A');
    game.active = true; use(B);
    const before = JSON.stringify(B.S.getProfiles());
    ok((await cB.applyUpdates()).error === 'game' && JSON.stringify(B.S.getProfiles()) === before && !!upd(), 'during an active game the update is deferred and nothing changes');
    game.active = false; sv.calls.length = 0;
    const r1 = await cB.applyUpdates();
    ok(r1.ok && r1.restored === 1 && B.S.getProfile(miaId) && B.S.getProfile(miaId).name === 'Mia' && !upd(), 'Update now downloads and applies a new profile without a parent');
    ok(sv.calls.filter(c => c.method === 'GET').every(c => /\/profiles\/[^/]+$/.test(c.path)) && B.S.hasBackup(), 'only the needed profile is downloaded and an Undo copy is kept');
    sv.calls.length = 0; await advance(60000, cB);
    ok(sv.puts().length === 0 && B.state().profiles[miaId].version === 1, 'the applied data is not uploaded back');

    use(A); A.S.getProfile(miaId).totals.games = 9; A.S.save(); await advance(5000, cA);
    cB.checkNow(); await advance(3000, cB);
    ok(upd() && upd().kind === 'update' && B.S.getProfile(miaId).totals.games === 0, 'an update from A is detected and not applied by itself');
    use(B);
    const r2 = await cB.applyUpdates();
    ok(r2.ok && B.S.getProfile(miaId).totals.games === 9 && B.state().profiles[miaId].version === 2 && !upd(), 'Update now applies the newer version and records it');

    // Later (decline) and newer versions
    use(A); A.S.getProfile(miaId).totals.games = 10; A.S.save(); await advance(5000, cA);
    cB.checkNow(); await advance(3000, cB);
    cB.declineUpdates([miaId]);
    ok(upd().declined === true && B.S.getProfile(miaId).totals.games === 9 && (await cB.applyUpdates()).restored === 0, 'Later changes no local data and Update now ignores a declined version');
    use(A); A.S.getProfile(miaId).totals.games = 11; A.S.save(); await advance(5000, cA);
    cB.checkNow(); await advance(3000, cB);
    ok(upd().declined === false && upd().version === 4, 'a newer version is offered again');
    use(B);
    ok((await cB.applyUpdates()).ok && B.S.getProfile(miaId).totals.games === 11, 'the newer version applies');

    // changed on both devices: never applied silently
    use(A); A.S.getProfile(miaId).totals.games = 20; A.S.save(); await advance(5000, cA);
    use(B); B.S.getProfile(miaId).totals.games = 30; B.S.save();
    cB.checkNow(); await advance(6000, cB);
    ok(upd() && upd().kind === 'conflict', 'a profile changed on both devices is a conflict');
    const rc = await cB.applyUpdates();
    ok(rc.ok && rc.restored === 0 && B.S.getProfile(miaId).totals.games === 30 && upd().kind === 'conflict', 'Update now never touches a conflict');
    ok((await cB.keepLocal(miaId, { confirmed: true })).error === 'parent', 'the existing conflict resolution still needs a parent');
    parentOn.v = true;
    ok((await cB.keepLocal(miaId, { confirmed: true })).ok, 'the parent can still resolve it (keep this device)');
    parentOn.v = false;
    await advance(5000, cB);

    // changed here after the check but before applying: nothing is replaced
    use(A); cA.checkNow(); await advance(3000, cA);
    ok((await cA.applyUpdates()).ok && A.S.getProfile(miaId).totals.games === 30, 'device A takes the kept data the same simple way (two-way)');
    A.S.getProfile(miaId).totals.games = 40; A.S.save(); await advance(5000, cA);
    cB.checkNow(); await advance(3000, cB);
    ok(upd() && upd().kind === 'update', 'another update is found');
    use(B); B.S.getProfile(miaId).totals.games = 99; B.S.save();
    const rl = await cB.applyUpdates();
    ok(rl.ok === false && rl.error === 'changed_here' && B.S.getProfile(miaId).totals.games === 99, 'a profile changed here since the last sync is not replaced');

    // OFF: no offers, no checks
    ok(cB.setEnabled(false).ok && cB.getUpdates().length === 0, 'turning sync OFF clears update offers');
    sv.calls.length = 0; cB.checkNow(); await advance(60000, cB);
    ok(sv.calls.length === 0 && (await cB.applyUpdates()).error === 'unavailable', 'OFF: no update checks and Update now does nothing');
    globalThis.MQParent = { isUnlocked: () => true };
  }

  // ---- Settings / banner UI for updates (fake MQCloud, real MQParent) ----
  {
    const { solveParent } = require('./parent-solver');
    const calls = [];
    let updates = [{ id: 'p1', kind: 'update', name: 'Mia', avatar: '🦊', version: 2, updatedAt: 1, declined: false }];
    let listeners = [];
    const remoteList = [
      { id: 'p1', name: 'Mia', avatar: '🦊', kind: 'conflict', version: 2, localExists: true, localName: 'Mia', sameName: false },
      { id: 'p9', name: 'Leo', avatar: '🐼', kind: 'new', version: 1, localExists: false, localName: '', sameName: true }
    ];
    const fake = {
      getStatus: () => ({ enabled: true, backupOn: true, paused: false, reason: '', registered: true, lastBackupAt: 0, error: '', conflicts: 0, pending: false }),
      onStatus: () => {}, onUpdates: (fn) => listeners.push(fn), getUpdates: () => updates,
      declineUpdates: (ids) => { calls.push('decline:' + (ids ? ids.join() : 'all')); updates = updates.map(u => ({ ...u, declined: true })); listeners.forEach(f => f(updates)); return { ok: true }; },
      listRemote: async () => ({ ok: true, profiles: remoteList }),
      restore: async (ids, o) => { calls.push('restore:' + ids.join() + ':' + (o.replaceIds || []).join()); return { ok: true, restored: ids.length, renamed: 0 }; },
      keepLocal: async (id) => { calls.push('keep:' + id); return { ok: true }; },
      setEnabled: () => ({ ok: true }), revealKey: () => ({ ok: false, error: 'none' }), checkKey: async () => ({ ok: false, error: 'invalid' }), connectKey: async () => ({ ok: false, error: 'invalid' })
    };
    let pw = null;
    const ui = await pageWith(w => { pw = w; w.MQCloud = fake; });
    const $$ = ui.$;
    const tick = () => new Promise(r => pw.setTimeout(r, 0));
    const unlock = () => { $$('cloudParentAnswer').value = solveParent($$('cloudParentChallenge').textContent); [...$$('cloudParent').querySelectorAll('button')].find(b => b.textContent === 'Unlock').click(); };
    ok(!$$('cloudUpdateBanner').classList.contains('hidden') && $$('cloudUpdateText').textContent === 'An updated profile is available from another device. Would you like to update it now?' && $$('cloudBannerDownload').textContent === 'Update now' && $$('cloudBannerLater').textContent === 'Later', 'banner is a simple prompt: Update now / Later');
    ok(/Cloud updates waiting/.test($$('settingsButton').textContent) && /Mia/.test($$('cloudUpdatesInfo').textContent), 'pending updates are visible from the Parent Area (Settings card) and Settings');
    $$('cloudBannerLater').click();
    ok(calls[0] === 'decline:p1' && $$('cloudUpdateBanner').classList.contains('hidden') && /Cloud updates waiting/.test($$('settingsButton').textContent), 'Later hides the prompt, changes nothing, and the update stays listed in the Parent Area');
    $$('settingsButton').click();
    $$('cloudReviewButton').click(); unlock(); await tick();
    ok(!!$$('cloudChoice_p1') && !!$$('cloudChoice_p9') && $$('cloudChoice_p1').value === 'skip' && $$('cloudChoice_p9').value === 'cloud', 'chooser: a conflict defaults to Not now; a new profile defaults to Download');
    ok(/renamed/.test($$('cloudParent').textContent) && /both devices/.test($$('cloudParent').textContent), 'chooser explains duplicate names and conflicts');
    $$('cloudChoice_p1').value = 'cloud';
    $$('cloudApplyButton').click();
    ok(!!$$('cloudReplaceConfirmButton') && !calls.some(c => c.startsWith('restore')) && /Mia/.test($$('cloudParent').textContent), 'replacing an existing profile needs a second explicit confirmation before anything is downloaded');
    $$('cloudReplaceConfirmButton').click(); await tick();
    ok(calls.includes('restore:p1,p9:p1') && $$('cloudParent').classList.contains('hidden') && pw.MQParent.isUnlocked() === false && /Downloaded 2/.test($$('cloudKeyMessage').textContent), 'confirmed: both profiles are downloaded, only the existing one is marked for replacement, parent lock closes');
    ui.close();
  }

  // ---- Update now: no Parent Area, no profile list, no second confirmation (fake MQCloud) ----
  {
    const calls = [];
    let updates = [{ id: 'p1', kind: 'update', name: 'Mia', avatar: '🦊', version: 2, updatedAt: 1, declined: false }];
    let result = { ok: true, restored: 1 };
    const listeners = [];
    const push = () => listeners.forEach(f => f(updates));
    const fake = {
      getStatus: () => ({ enabled: true, backupOn: true, paused: false, reason: '', registered: true, lastBackupAt: 0, error: '', conflicts: 0, pending: false, syncState: 'synced' }),
      onStatus: () => {}, onUpdates: (fn) => listeners.push(fn), getUpdates: () => updates,
      declineUpdates: (ids) => { calls.push('decline:' + ids.join()); return { ok: true }; },
      listRemote: async () => { calls.push('list'); return { ok: true, profiles: [] }; },
      applyUpdates: async () => { calls.push('apply'); if (result.ok) { updates = []; push(); } return result; },
      setEnabled: () => ({ ok: true }), revealKey: () => ({ ok: false, error: 'none' })
    };
    let pw = null;
    const ui = await pageWith(w => { pw = w; w.MQCloud = fake; });
    const $$ = ui.$;
    const tick = () => new Promise(r => pw.setTimeout(r, 0));
    $$('cloudBannerDownload').click();
    ok($$('cloudUpdateText').textContent === 'Updating…' && $$('cloudBannerDownload').classList.contains('hidden'), 'Update now shows progress at once');
    await tick();
    ok(calls.join() === 'apply' && $$('cloudUpdateText').textContent === 'Profile updated.' && !$$('cloudParentChallenge') && !$$('cloudChoice_p1') && !calls.includes('list'), 'Update now applies the update with no parent question, no profile list and no extra confirmation; a short success message shows');
    ui.close();

    updates = [{ id: 'p1', kind: 'update', name: 'Mia', avatar: '🦊', version: 3, updatedAt: 1, declined: false }];
    result = { ok: false, error: 'game' };
    const ui2 = await pageWith(w => { pw = w; w.MQCloud = fake; });
    ui2.$('cloudBannerDownload').click(); await tick();
    ok(/Could not update/.test(ui2.$('cloudUpdateText').textContent) && /game is in progress/i.test(ui2.$('cloudUpdateText').textContent), 'a failed update shows a short failure message');
    ui2.close();

    updates = [{ id: 'p1', kind: 'conflict', name: 'Mia', avatar: '🦊', version: 3, updatedAt: 1, declined: false }];
    const ui3 = await pageWith(w => { pw = w; w.MQCloud = fake; });
    ok(/needs to choose/.test(ui3.$('cloudUpdateText').textContent) && ui3.$('cloudBannerDownload').textContent === 'Review', 'a conflict keeps the parent review instead of the simple prompt');
    calls.length = 0;
    ui3.$('cloudBannerDownload').click();
    ok(!calls.includes('apply'), 'a conflict is never applied by Update now');
    ui3.close();
  }

  // ---- store hook and wiring ----
  const pwaFiles = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
  ok(/'cloud\.js'/.test(pwaFiles) && /<script src="cloud\.js"><\/script>/.test(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')), 'cloud.js is loaded by index.html and precached by the service worker');

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll cloud backup checks passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('cloud check crashed:', e && e.stack ? e.stack : e); process.exit(1); });
