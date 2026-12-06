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
  function newDevice(srv, { names = ['Mia'], origin = ORIGIN, failKey = '', mem = {} } = {}) {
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
      origin: dev.origin, allowedOrigin: ORIGIN, apiBase: 'https://api.example.test', subtle: globalThis.crypto.subtle, ...extra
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
  ok(!srv.calls.some(c => c.method === 'GET'), 'backup is one-way: nothing is read back from the cloud');

  // =========================================================================
  // 2. Existing device key reuse (a later visit) + no unnecessary uploads
  // =========================================================================
  srv.calls.length = 0;
  dev.load();
  cloud = dev.cloud();
  cloud.start();
  await advance(6000, cloud);
  ok(srv.calls.length === 0, 'a later visit reuses the key: no registration and no upload when nothing changed');
  ok(dev.state().deviceKey === st.deviceKey, 'the stored key is unchanged');

  // =========================================================================
  // 3. Automatic backup after changes: debounce, only changed profiles
  // =========================================================================
  const key = st.deviceKey;
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 40);
  dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 50);
  dev.S.addProfile('Zed', '🐼');
  await advance(10000, cloud);
  ok(srv.puts().length === 0, 'changes wait for the debounce period before uploading');
  await advance(6000, cloud);
  ok(srv.puts().length === 2, 'several quick changes become one upload per changed profile (the unchanged profile is not re-uploaded)');
  ok(srv.versions()[mia.id] === 2 && srv.versions()[profileId(dev, 'Zed')] === 1 && srv.versions()[profileId(dev, 'Leo')] === 1, 'changed profile moved to version 2, new profile created, untouched profile still version 1');
  ok((await srv.read(key, mia.id)).profile.playzone.balloonBest === 50, 'the latest change is in the cloud');
  srv.calls.length = 0;
  for (let i = 0; i < 14; i++) { dev.S.recordPlayzone(dev.S.getProfile(mia.id), 'balloon', 51 + i); await advance(10000, cloud); }
  ok(srv.puts().length >= 1 && srv.puts().length <= 3, 'constant changes (e.g. while playing) still upload within the maximum wait, but not once per change');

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
  await advance(20000, cloud);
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
  ok(cloud.getStatus().conflicts === 1 && /different data/i.test(cloud.getStatus().error), 'the conflict is reported in the status');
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
  dev.S.recordPlayzone(dev.S.getProfiles()[0], 'balloon', 77);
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
    ok(c.getStatus().backupOn === true && c.getStatus().enabled && !d.mem[Cloud.PREF_KEY], 'backup defaults to ON (nothing stored yet)');
    await advance(6000, c);
    const keyA = d.state().deviceKey;
    const posts = () => sv.calls.filter(x => x.method === 'POST').length;
    ok(KEY_RE.test(keyA) && sv.puts().length === 2, 'default ON: the device registered and both profiles were backed up');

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
    ['questions.js', 'trophies.js', 'parent.js', 'report.js', 'store.js', 'audio.js', 'menus.js', 'game.js'].forEach(f => w.eval(fs.readFileSync(path.join(PUBLIC, f), 'utf8')));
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
      onStatus: () => {},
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

    ok($$('cloudToggle').textContent === 'Turn off' && $$('cloudToggle').getAttribute('aria-checked') === 'true', 'Settings: backup switch shows ON by default');
    $$('cloudToggle').click();
    ok(calls.join() === 'set:false' && $$('cloudToggle').textContent === 'Turn on' && $$('cloudToggle').getAttribute('aria-checked') === 'false' && $$('cloudEnabled').textContent.startsWith('Off'), 'the switch turns backup off and the status shows it');
    $$('cloudToggle').click();
    ok(on === true && $$('cloudToggle').textContent === 'Turn off', 'the switch turns backup on again');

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

  // ---- store hook and wiring ----
  const pwaFiles = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
  ok(/'cloud\.js'/.test(pwaFiles) && /<script src="cloud\.js"><\/script>/.test(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')), 'cloud.js is loaded by index.html and precached by the service worker');

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll cloud backup checks passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('cloud check crashed:', e && e.stack ? e.stack : e); process.exit(1); });
