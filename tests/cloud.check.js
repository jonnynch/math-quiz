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
    dev.cloud = () => Cloud.create({
      store: dev.S, storage: ls, fetch: srv.fetch, setTimeout: setT, clearTimeout: clearT, now: () => clock.t,
      isOnline: () => srv.online, onOnline: (fn) => srv.onlineHandlers.push(fn),
      origin: dev.origin, allowedOrigin: ORIGIN, apiBase: 'https://api.example.test', subtle: globalThis.crypto.subtle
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
  const beta = newDevice(newCloudServer(), { names: ['Bea'], origin: 'https://math-beta.jonchngau.workers.dev' });
  const betaCloud = Cloud.create({ store: beta.S, storage: beta.ls, fetch: beta.srv.fetch, setTimeout: setT, clearTimeout: clearT, now: () => clock.t, origin: beta.origin, apiBase: 'https://api.example.test', subtle: globalThis.crypto.subtle });
  betaCloud.start();
  ok(betaCloud.getStatus().enabled, 'the math-beta address is an accepted origin by default');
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

  // ---- store hook and wiring ----
  const pwaFiles = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
  ok(/'cloud\.js'/.test(pwaFiles) && /<script src="cloud\.js"><\/script>/.test(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')), 'cloud.js is loaded by index.html and precached by the service worker');

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll cloud backup checks passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('cloud check crashed:', e && e.stack ? e.stack : e); process.exit(1); });
