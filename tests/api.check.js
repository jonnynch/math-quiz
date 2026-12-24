// Checks for the cloud backup Worker (api/src/worker.mjs) against the real D1 migrations, run on an in-memory SQLite. No network.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };

const ORIGIN = 'https://math.example.test';
const BETA = 'https://math-beta.example.test';
const logs = [];
['log', 'warn', 'error', 'info'].forEach(m => { console[m] = ((orig) => (...a) => { logs.push(a.map(String).join(' ')); if (m === 'log') orig(...a); })(console[m].bind(console)); });

// Minimal D1 stand-in: same prepare/bind/first/all/run/batch surface; batch is one atomic transaction.
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const dir = path.join(__dirname, '..', 'api', 'migrations');
  fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort().forEach(f => db.exec(fs.readFileSync(path.join(dir, f), 'utf8')));
  const runSync = (sql, args) => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => runSync(sql, args)
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = list.map(s => runSync(s.sql, s.args)); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  };
}

(async () => {
  const worker = (await import(path.join(__dirname, '..', 'api', 'src', 'worker.mjs'))).default;
  const DB = fakeD1();
  const env = { DB, APP_ORIGIN: ORIGIN };
  const multi = { DB, APP_ORIGIN: ORIGIN + ',' + BETA };
  let ipCounter = 0;
  const newIp = () => `203.0.113.${++ipCounter}`;

  async function call(method, url, { key, body, raw, origin, ip, headers = {}, type = 'application/json', e = env } = {}) {
    const h = { 'CF-Connecting-IP': ip || newIp(), ...headers };
    if (key) h.Authorization = `Bearer ${key}`;
    if (origin) h.Origin = origin;
    let payload;
    if (raw !== undefined) { payload = raw; h['Content-Type'] = type; } else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = type; }
    const res = await worker.fetch(new Request('https://api.example.test' + url, { method, headers: h, body: payload }), e);
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch (err) { /* empty body */ }
    return { status: res.status, data, headers: res.headers, text };
  }
  const register = async (ip) => (await call('POST', '/api/v1/devices', { ip })).data;
  const profile = (over = {}) => ({
    id: 'pMia', name: 'Mia', avatar: '🦊', icon: '🐶', created: 1700000000000, stickers: ['🐶', '🐱'],
    totals: { games: 3, correct: 20, taps: 30, correctTaps: 22, bestStreak: 5 }, bests: { 'g1:all': 12 },
    history: [{ t: 1, level: 'g1', topic: 'all', mode: 'solo', seconds: 60, score: 5, taps: 6, correctTaps: 5, avgTime: 2, streak: 3, played: 55 }],
    trophies: { g1: { completed: 3, correct: 20, streak: 2, best: 5, unlocked: ['bronze'] } }, lastSetup: { difficulty: 'g1', topic: 'all' },
    schoolGrade: 2,
    rewards: { rule: 2, earned: 30, redeemed: 10, pending: {}, session: null, earnTx: [{ t: 1, grade: 1, completed: 10, correct: 9, minutes: 5 }], redeemTx: [{ t: 2, minutes: 10 }], adjustTx: [], settled: [] },
    playzone: { reactionBest: 250, balloonBest: 40, session: null, log: [], design: null }, ...over
  });
  const put = (key, id, base, p, extra = {}) => call('PUT', `/api/v1/profiles/${id}`, { key, body: { baseVersion: base, schema: 2, profile: p, ...extra } });

  // --- registration
  const a = await register();
  ok(/^mqk_[A-Za-z0-9_-]{43}$/.test(a.deviceKey) && /^d_[0-9a-f]{24}$/.test(a.deviceId), 'registration returns a random device key and id');
  const b = await register();
  ok(a.deviceKey !== b.deviceKey && a.deviceId !== b.deviceId, 'each registration gets a different key');
  const row = DB.raw.prepare('SELECT * FROM devices WHERE id = ?').get(a.deviceId);
  ok(/^[0-9a-f]{64}$/.test(row.key_hash) && !JSON.stringify(row).includes(a.deviceKey), 'only a SHA-256 hash of the key is stored');
  const dump = JSON.stringify(DB.raw.prepare('SELECT * FROM devices').all()) + JSON.stringify(DB.raw.prepare('SELECT * FROM rate_limits').all());
  ok(!dump.includes(a.deviceKey) && !dump.includes('203.0.113.'), 'database holds neither plaintext keys nor raw IP addresses');
  const regIp = '198.51.100.9';
  let last;
  for (let i = 0; i < 11; i++) last = await call('POST', '/api/v1/devices', { ip: regIp });
  ok(last.status === 429 && Number(last.headers.get('Retry-After')) > 0, 'registration is rate limited per IP (429 + Retry-After)');
  ok((await call('GET', '/api/v1/devices')).status === 405, 'registration endpoint only accepts POST');

  // --- authentication
  ok((await call('GET', '/api/v1/version')).status === 401, 'no key is rejected');
  ok((await call('GET', '/api/v1/version', { key: 'nope' })).status === 401, 'malformed key is rejected');
  ok((await call('GET', '/api/v1/version', { key: 'mqk_' + 'A'.repeat(43) })).status === 401, 'unknown well-formed key is rejected');
  const good = await call('GET', '/api/v1/version', { key: a.deviceKey });
  ok(good.status === 200 && good.data.dataVersion === 0 && good.data.profiles.length === 0, 'valid key is accepted');
  ok(good.headers.get('Cache-Control') === 'no-store' && !good.text.includes(a.deviceKey), 'responses are not cached and do not echo the key');
  const badIp = '198.51.100.77';
  for (let i = 0; i < 20; i++) await call('GET', '/api/v1/version', { key: 'mqk_' + 'B'.repeat(43), ip: badIp });
  ok((await call('GET', '/api/v1/version', { key: a.deviceKey, ip: badIp })).status === 429, 'repeated failures lock the IP out, even for a valid key');
  ok((await call('GET', '/api/v1/version', { key: a.deviceKey, ip: newIp() })).status === 200, 'the lockout does not affect other IPs');
  DB.raw.prepare('UPDATE devices SET revoked_at = 1 WHERE id = ?').run(b.deviceId);
  ok((await call('GET', '/api/v1/version', { key: b.deviceKey })).status === 401, 'a revoked device key is rejected');

  // --- invalid requests
  const K = a.deviceKey;
  ok((await call('GET', '/api/v1/nope', { key: K })).status === 404, 'unknown route is 404');
  ok((await call('DELETE', '/api/v1/profiles/pMia', { key: K })).status === 405, 'unsupported method is 405');
  ok((await put(K, 'bad id!', 0, profile())).status === 400, 'invalid profile id in the URL is rejected');
  ok((await call('PUT', '/api/v1/profiles/pMia', { key: K, raw: '{oops', type: 'application/json' })).status === 400, 'invalid JSON is rejected');
  ok((await call('PUT', '/api/v1/profiles/pMia', { key: K, raw: '[]' })).status === 400, 'non-object body is rejected');
  ok((await call('PUT', '/api/v1/profiles/pMia', { key: K, raw: '{}', type: 'text/plain' })).status === 415, 'non-JSON content type is rejected');
  ok((await call('PUT', '/api/v1/profiles/pMia', { key: K, raw: JSON.stringify({ baseVersion: 0, schema: 2, profile: profile({ history: [], pad: 'x'.repeat(1000001) }) }) })).status === 413, 'oversized body is rejected');
  const invalid = {
    'missing baseVersion': { schema: 2, profile: profile() },
    'negative baseVersion': { baseVersion: -1, schema: 2, profile: profile() },
    'fractional baseVersion': { baseVersion: 1.5, schema: 2, profile: profile() },
    'missing schema': { baseVersion: 0, profile: profile() },
    'profile not an object': { baseVersion: 0, schema: 2, profile: 'x' },
    'empty name': { baseVersion: 0, schema: 2, profile: profile({ name: '  ' }) },
    'name too long': { baseVersion: 0, schema: 2, profile: profile({ name: 'x'.repeat(31) }) },
    'id mismatch': { baseVersion: 0, schema: 2, profile: profile({ id: 'other' }) },
    'bad schoolGrade': { baseVersion: 0, schema: 2, profile: profile({ schoolGrade: 9 }) },
    'stickers not a list': { baseVersion: 0, schema: 2, profile: profile({ stickers: 'x' }) },
    'history too long': { baseVersion: 0, schema: 2, profile: profile({ history: new Array(1001).fill({}) }) },
    'rewards missing': { baseVersion: 0, schema: 2, profile: (() => { const p = profile(); delete p.rewards; return p; })() },
    'trophies not an object': { baseVersion: 0, schema: 2, profile: profile({ trophies: [] }) }
  };
  for (const [label, body] of Object.entries(invalid)) ok((await call('PUT', '/api/v1/profiles/pMia', { key: K, body })).status === 400, `invalid save rejected: ${label}`);
  ok((await call('GET', '/api/v1/profiles', { key: K })).data.profiles.length === 0, 'rejected saves stored nothing');

  // --- save and retrieve
  const mia = profile();
  const saved = await put(K, 'pMia', 0, mia);
  ok(saved.status === 200 && saved.data.version === 1 && saved.data.dataVersion === 1, 'first save creates version 1');
  const got = await call('GET', '/api/v1/profiles/pMia', { key: K });
  ok(got.status === 200 && got.data.version === 1 && JSON.stringify(got.data.profile) === JSON.stringify(mia) && got.data.schema === 2, 'saved profile (progress, stickers, trophies, screen time, playzone) reads back unchanged');
  // Learning records ride inside the progress section (own device, so the checks below are unaffected).
  const KL = (await register()).deviceKey;
  const withLearning = profile({ learning: { answers: [{ t: 5, g: 3, c: 'fractions', f: 0, ok: 1, ms: 900 }, { t: 4, g: 3, c: 'add', d: 2, f: 1, ok: 1 }] } });
  const savedL = await put(KL, 'pMia', 0, withLearning);
  const gotL = await call('GET', '/api/v1/profiles/pMia', { key: KL });
  ok(savedL.status === 200 && gotL.data.profile.learning && JSON.stringify(gotL.data.profile) === JSON.stringify(withLearning), 'learning records are saved with the progress section and read back unchanged');
  ok(!('learning' in got.data.profile), 'a profile saved by an older app (no learning records) still reads back without them');
  ok((await put(KL, 'pMia', gotL.data.version, { ...withLearning, learning: 'oops' })).status === 400 && (await put(KL, 'pMia', gotL.data.version, { ...withLearning, learning: { answers: new Array(1001).fill({}) } })).status === 400, 'invalid learning data is rejected');
  const KLang = (await register()).deviceKey;
  const withLang = profile({ language: 'zh-Hant' });
  const savedLang = await put(KLang, 'pMia', 0, withLang);
  const gotLang = await call('GET', '/api/v1/profiles/pMia', { key: KLang });
  ok(savedLang.status === 200 && gotLang.data.profile.language === 'zh-Hant' && JSON.stringify(gotLang.data.profile) === JSON.stringify(withLang), 'profile language is saved with the progress section and read back unchanged');
  ok(!('language' in got.data.profile), 'a profile saved without language still reads back without it');
  ok((await put(KLang, 'pMia', gotLang.data.version, { ...withLang, language: 'fr' })).status === 400 && (await put(KLang, 'pMia', gotLang.data.version, { ...withLang, language: 123 })).status === 400, 'invalid profile language is rejected');
  const list = await call('GET', '/api/v1/profiles', { key: K });
  ok(list.data.profiles.length === 1 && list.data.dataVersion === 1 && list.data.profiles[0].profile.name === 'Mia', 'profile list returns all profiles with the data version');
  const ver = await call('GET', '/api/v1/version', { key: K });
  ok(ver.data.dataVersion === 1 && ver.data.profiles[0].id === 'pMia' && ver.data.profiles[0].version === 1, 'version check lists profile versions');
  const mia2 = profile({ totals: { games: 4, correct: 25, taps: 40, correctTaps: 30, bestStreak: 6 }, name: 'Mia R' });
  const upd = await put(K, 'pMia', 1, mia2);
  ok(upd.status === 200 && upd.data.version === 2 && upd.data.dataVersion === 2, 'update with the current version succeeds');
  ok((await call('GET', '/api/v1/profiles/pMia', { key: K })).data.profile.name === 'Mia R', 'update is visible');
  ok((await put(K, 'pLeo', 0, profile({ id: 'pLeo', name: 'Leo' }))).data.dataVersion === 3, 'a second profile raises the data version');

  // --- version conflicts
  const stale = await put(K, 'pMia', 1, profile({ name: 'Stale' }));
  ok(stale.status === 409 && stale.data.currentVersion === 2, 'stale baseVersion is a conflict that reports the current version');
  ok((await call('GET', '/api/v1/profiles/pMia', { key: K })).data.profile.name === 'Mia R', 'a conflicting save changes nothing');
  ok((await put(K, 'pMia', 0, profile())).status === 409, 'creating over an existing profile is a conflict');
  ok((await put(K, 'pNew', 5, profile({ id: 'pNew' }))).status === 404, 'updating a profile that does not exist is 404');
  const race = await Promise.all([put(K, 'pLeo', 1, profile({ id: 'pLeo', name: 'Leo A' })), put(K, 'pLeo', 1, profile({ id: 'pLeo', name: 'Leo B' }))]);
  ok(race.map(r => r.status).sort().join() === '200,409', 'two concurrent saves with the same base: one wins, one conflicts');
  ok((await call('GET', '/api/v1/profiles/pLeo', { key: K })).data.version === 2, 'the loser did not bump the version');

  // --- cross-device access
  const c = await register();
  ok((await call('GET', '/api/v1/profiles/pMia', { key: c.deviceKey })).status === 404, 'another device cannot read a profile');
  ok((await call('GET', '/api/v1/profiles', { key: c.deviceKey, headers: { 'X-Device-Id': a.deviceId } })).data.profiles.length === 0, 'a client-supplied device id is ignored');
  ok((await put(c.deviceKey, 'pMia', 2, profile({ name: 'Hacked' }))).status === 404, 'another device cannot update a profile');
  ok((await call('PUT', '/api/v1/profiles/pMia', { key: c.deviceKey, body: { deviceId: a.deviceId, baseVersion: 0, schema: 2, profile: profile({ name: 'Mine' }) } })).status === 200, 'the same profile id on another device is a separate profile');
  ok((await call('GET', '/api/v1/profiles/pMia', { key: K })).data.profile.name === 'Mia R', 'the first device profile is untouched');
  ok((await call('GET', '/api/v1/version', { key: c.deviceKey })).data.dataVersion === 1, 'data versions are per device');

  // --- origin and CORS
  ok((await call('GET', '/api/v1/version', { key: K, origin: 'https://evil.example' })).status === 403, 'a browser request from another origin is refused');
  const evil = await call('GET', '/api/v1/version', { key: K, origin: 'https://evil.example' });
  ok(!evil.headers.get('Access-Control-Allow-Origin'), 'no CORS headers for a refused origin');
  const allowed = await call('GET', '/api/v1/version', { key: K, origin: ORIGIN });
  ok(allowed.status === 200 && allowed.headers.get('Access-Control-Allow-Origin') === ORIGIN && allowed.headers.get('Vary') === 'Origin' && !allowed.headers.get('Access-Control-Allow-Credentials'), 'APP_ORIGIN gets exact-origin CORS headers, no credentials');
  ok((await call('GET', '/api/v1/version', { origin: ORIGIN })).status === 401, 'an allowed origin without a key is still unauthorised (CORS is not authentication)');
  const spaced = { DB, APP_ORIGIN: `${ORIGIN}, ${BETA}` };
  ok((await call('GET', '/api/v1/version', { key: K, origin: BETA, e: spaced })).headers.get('Access-Control-Allow-Origin') === BETA && (await call('GET', '/api/v1/version', { key: K, origin: ORIGIN, e: spaced })).status === 200 && (await call('GET', '/api/v1/version', { key: K, origin: 'https://evil.example.test', e: spaced })).status === 403, 'APP_ORIGIN may list several exact origins (spaces after commas are ignored); others are still refused');
  // Deployed config: api/wrangler.jsonc APP_ORIGIN must list exactly the same origins the app (public/cloud.js) enables backup on.
  const deployed = { DB, APP_ORIGIN: /"APP_ORIGIN"\s*:\s*"([^"]+)"/.exec(fs.readFileSync(path.join(__dirname, '..', 'api', 'wrangler.jsonc'), 'utf8'))[1] };
  const appOrigins = require(path.join(__dirname, '..', 'public', 'cloud.js')).APP_ORIGINS;
  ok(JSON.stringify(deployed.APP_ORIGIN.split(',').map(o => o.trim())) === JSON.stringify(appOrigins), 'wrangler APP_ORIGIN matches the app origin list');
  for (const o of appOrigins) ok((await call('GET', '/api/v1/version', { key: K, origin: o, e: deployed })).headers.get('Access-Control-Allow-Origin') === o, 'deployed config allows ' + o);
  ok((await call('GET', '/api/v1/version', { key: K, origin: 'https://math-beta.jonchngau.workers.dev', e: deployed })).status === 403, 'deployed config refuses an unlisted hostname');
  ok((await call('GET', '/api/v1/version', { origin: appOrigins[1], e: deployed })).status === 401, 'beta origin without a key is still unauthorised');
  const pre = await call('OPTIONS', '/api/v1/profiles/pMia', { origin: ORIGIN });
  ok(pre.status === 204 && /PUT/.test(pre.headers.get('Access-Control-Allow-Methods')) && /Authorization/.test(pre.headers.get('Access-Control-Allow-Headers')), 'preflight from APP_ORIGIN is answered');
  ok((await call('OPTIONS', '/api/v1/profiles/pMia', { origin: 'https://evil.example' })).status === 403, 'preflight from another origin is refused');
  for (const o of [ORIGIN, BETA]) {
    const r = await call('GET', '/api/v1/version', { key: K, origin: o, e: multi });
    ok(r.status === 200 && r.headers.get('Access-Control-Allow-Origin') === o && r.headers.get('Vary') === 'Origin', 'multi-origin config: ' + o + ' gets exact-origin CORS headers');
    const p = await call('OPTIONS', '/api/v1/profiles/pMia', { origin: o, e: multi });
    ok(p.status === 204 && p.headers.get('Access-Control-Allow-Origin') === o && /PUT/.test(p.headers.get('Access-Control-Allow-Methods')) && /Authorization/.test(p.headers.get('Access-Control-Allow-Headers')), 'multi-origin config: preflight from ' + o + ' is answered');
  }
  ok((await call('GET', '/api/v1/version', { key: K, origin: 'https://evil.example', e: multi })).status === 403, 'multi-origin config: unknown origin is refused');
  ok((await call('OPTIONS', '/api/v1/profiles/pMia', { origin: 'https://evil.example', e: multi })).status === 403, 'multi-origin config: preflight from unknown origin is refused');
  ok((await call('GET', '/api/v1/version', { key: K, origin: BETA + '.evil.example', e: multi })).status === 403, 'multi-origin config: origin matching is exact, not a prefix');
  ok((await call('GET', '/api/v1/version', { origin: BETA, e: multi })).status === 401, 'multi-origin config: an allowed origin without a key is still unauthorised');
  ok((await call('GET', '/api/v1/version', { key: K, origin: ORIGIN, e: { DB } })).status === 500, 'a browser request fails closed when APP_ORIGIN is not configured');

  // --- errors and logging
  const broken = { APP_ORIGIN: ORIGIN, DB: { prepare() { throw new Error('boom ' + K); } } };
  const fail = await call('GET', '/api/v1/version', { key: K, e: broken });
  ok(fail.status === 500 && fail.data.error === 'server_error' && !fail.text.includes('boom'), 'internal errors return a generic 500');
  ok(!logs.some(l => l.includes(K) || l.includes(a.deviceKey) || l.includes(c.deviceKey)), 'no device key appears in any log');

  console.log(failures ? `\n${failures} FAILED` : '\nAll API checks passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL unexpected error: ' + (e && e.stack || e)); process.exit(1); });
