// Math Quiz cloud backup API (Cloudflare Worker + D1). Used by public/cloud.js for upload and parent-confirmed download. See api/README.md.
// Auth: `Authorization: Bearer <device key>`. The device is always derived from the key, never from the request.

const MAX_BODY = 1000000;            // bytes, same cap as a backup file in store.js
const MAX_PROFILES = 20;             // per device (the app allows 8)
const MAX_HISTORY = 1000;
const MAX_LEARNING = 1000;            // learning records per profile (the app keeps 300)
const MAX_VERSION = 2147483647;
const ID_RE = /^[A-Za-z0-9_-]{1,30}$/;
const KEY_RE = /^mqk_[A-Za-z0-9_-]{43}$/;
const LIMITS = {
  register: { max: 10, windowSec: 3600 },   // new devices per IP
  authFail: { max: 20, windowSec: 900 },    // failed key checks per IP, then locked out for the rest of the window
  device: { max: 120, windowSec: 60 }       // requests per device
};
const SECTIONS = ['progress', 'stickers', 'trophies', 'rewards', 'playzone'];

class HttpError extends Error {
  constructor(status, code, extra, headers) { super(code); this.status = status; this.code = code; this.extra = extra || {}; this.headers = headers || {}; }
}

const enc = new TextEncoder();
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Device keys are 256 random bits, so a fast hash is enough (nothing to brute-force or look up in a table).
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

function json(status, body, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
  });
}

// ---- rate limiting (fixed windows in D1) ----
const windowStart = (now, lim) => Math.floor(now / (lim.windowSec * 1000)) * lim.windowSec * 1000;
const retryAfter = (now, lim) => Math.max(1, Math.ceil((windowStart(now, lim) + lim.windowSec * 1000 - now) / 1000));
async function peek(env, name, id, lim, now) {
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE bucket = ? AND window_start = ?').bind(`${name}:${id}`, windowStart(now, lim)).first();
  return row ? row.count : 0;
}
async function bump(env, name, id, lim, now) {
  const row = await env.DB.prepare(
    'INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1) ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1 RETURNING count'
  ).bind(`${name}:${id}`, windowStart(now, lim)).first();
  return row.count;
}
const tooMany = (now, lim) => new HttpError(429, 'rate_limited', {}, { 'Retry-After': String(retryAfter(now, lim)) });
const clientId = async (request) => (await sha256(request.headers.get('CF-Connecting-IP') || 'unknown')).slice(0, 32);

// ---- device authentication ----
async function authenticate(request, env, ip, now) {
  if (await peek(env, 'authfail', ip, LIMITS.authFail, now) >= LIMITS.authFail.max) throw tooMany(now, LIMITS.authFail);
  const m = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') || '');
  const device = m && KEY_RE.test(m[1])
    ? await env.DB.prepare('SELECT id FROM devices WHERE key_hash = ? AND revoked_at IS NULL').bind(await sha256(m[1])).first()
    : null;
  if (!device) {
    await bump(env, 'authfail', ip, LIMITS.authFail, now);
    throw new HttpError(401, 'unauthorized', {}, { 'WWW-Authenticate': 'Bearer' });
  }
  if (await bump(env, 'device', device.id, LIMITS.device, now) > LIMITS.device.max) throw tooMany(now, LIMITS.device);
  return device.id;
}

// ---- request body ----
async function readJson(request) {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) throw new HttpError(415, 'unsupported_media_type');
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) throw new HttpError(413, 'body_too_large');
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY) throw new HttpError(413, 'body_too_large');
  let value;
  try { value = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { throw new HttpError(400, 'invalid_json'); }
  if (!isObj(value)) throw new HttpError(400, 'invalid_body', { message: 'Body must be a JSON object.' });
  return value;
}

const bad = (message) => new HttpError(400, 'invalid_body', { message });
const isNonNegInt = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

// Validates a full profile (the shape store.js saves) and splits it into columns + section documents.
function parseSave(profileId, body) {
  if (!isNonNegInt(body.baseVersion, MAX_VERSION)) throw bad('baseVersion must be a whole number (0 to create).');
  if (!Number.isInteger(body.schema) || body.schema < 1 || body.schema > 1000) throw bad('schema must be a whole number.');
  const p = body.profile;
  if (!isObj(p)) throw bad('profile must be an object.');
  if (p.id !== undefined && p.id !== profileId) throw bad('profile.id does not match the URL.');
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  if (!name || name.length > 30) throw bad('profile.name must be 1-30 characters.');
  if (typeof p.avatar !== 'string' || !p.avatar || p.avatar.length > 16) throw bad('profile.avatar must be a short string.');
  if (typeof p.icon !== 'string' || p.icon.length > 16) throw bad('profile.icon must be a short string.');
  if (p.schoolGrade !== null && !(Number.isInteger(p.schoolGrade) && p.schoolGrade >= 1 && p.schoolGrade <= 6)) throw bad('profile.schoolGrade must be 1-6 or null.');
  if (!(Number.isFinite(p.created) && p.created >= 0)) throw bad('profile.created must be a number.');
  if (!Array.isArray(p.stickers) || p.stickers.length > 1000 || !p.stickers.every(s => typeof s === 'string' && s.length <= 16)) throw bad('profile.stickers must be a list of stickers.');
  if (!Array.isArray(p.history) || p.history.length > MAX_HISTORY) throw bad('profile.history must be a list.');
  for (const k of ['totals', 'bests', 'trophies', 'rewards', 'playzone']) if (!isObj(p[k])) throw bad(`profile.${k} must be an object.`);
  if (p.lastSetup !== null && !isObj(p.lastSetup)) throw bad('profile.lastSetup must be an object or null.');
  // Learning records (optional: older app versions do not send them). Kept inside the progress section, so no new table.
  if (p.learning !== undefined && !(isObj(p.learning) && Array.isArray(p.learning.answers) && p.learning.answers.length <= MAX_LEARNING)) throw bad('profile.learning must hold a list of answers.');
  // Optional profile question language (stored in progress section so no new table/migration is needed).
  if (p.language !== undefined && p.language !== 'en' && p.language !== 'zh-Hant') throw bad('profile.language must be en or zh-Hant.');
  return {
    baseVersion: body.baseVersion,
    schema: body.schema,
    columns: { name, avatar: p.avatar, schoolGrade: p.schoolGrade, created: p.created },
    sections: {
      progress: {
        totals: p.totals, bests: p.bests, history: p.history, lastSetup: p.lastSetup,
        ...(p.learning !== undefined ? { learning: p.learning } : {}),
        ...(p.language !== undefined ? { language: p.language } : {})
      },
      stickers: { stickers: p.stickers, icon: p.icon },
      trophies: p.trophies,
      rewards: p.rewards,
      playzone: p.playzone
    }
  };
}

function assemble(row, data) {
  const progress = JSON.parse(data.progress), stickers = JSON.parse(data.stickers);
  return {
    version: row.version,
    updatedAt: row.updated_at,
    schema: row.schema_version,
    profile: {
      id: row.id, name: row.name, avatar: row.avatar, icon: stickers.icon, created: row.client_created_at,
      stickers: stickers.stickers, totals: progress.totals, bests: progress.bests, history: progress.history,
      trophies: JSON.parse(data.trophies), lastSetup: progress.lastSetup, schoolGrade: row.school_grade,
      rewards: JSON.parse(data.rewards), playzone: JSON.parse(data.playzone),
      ...(progress.learning ? { learning: progress.learning } : {}),
      ...(progress.language ? { language: progress.language } : {})
    }
  };
}

async function loadProfiles(env, deviceId, profileId) {
  const one = profileId ? ' AND id = ?' : '';
  const args = profileId ? [deviceId, profileId] : [deviceId];
  const rows = (await env.DB.prepare(`SELECT * FROM profiles WHERE device_id = ? AND version > 0${one} ORDER BY created_at, id`).bind(...args).all()).results;
  const data = (await env.DB.prepare(`SELECT profile_id, section, data FROM profile_data WHERE device_id = ?${profileId ? ' AND profile_id = ?' : ''}`).bind(...args).all()).results;
  const byProfile = {};
  data.forEach(d => { (byProfile[d.profile_id] = byProfile[d.profile_id] || {})[d.section] = d.data; });
  return rows.filter(r => SECTIONS.every(s => byProfile[r.id] && byProfile[r.id][s])).map(r => assemble(r, byProfile[r.id]));
}

const dataVersion = async (env, deviceId) =>
  (await env.DB.prepare('SELECT COALESCE(SUM(version), 0) AS v FROM profiles WHERE device_id = ?').bind(deviceId).first()).v;

// ---- handlers ----
async function register(request, env, ip, now) {
  if (await bump(env, 'register', ip, LIMITS.register, now) > LIMITS.register.max) throw tooMany(now, LIMITS.register);
  const key = 'mqk_' + b64url(randomBytes(32));
  const id = 'd_' + hex(randomBytes(12));
  await env.DB.prepare('INSERT INTO devices (id, key_hash, created_at) VALUES (?, ?, ?)').bind(id, await sha256(key), now).run();
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 86400000).run();
  return json(201, { deviceId: id, deviceKey: key });   // the only time the key is ever shown
}

async function saveProfile(request, env, deviceId, profileId, now) {
  const s = parseSave(profileId, await readJson(request));
  const base = s.baseVersion;
  const guard = '(SELECT version FROM profiles WHERE device_id = ? AND id = ?) = ?';
  const db = env.DB;
  const stmts = [];
  if (base === 0) {
    stmts.push(db.prepare(
      'INSERT OR IGNORE INTO profiles (device_id, id, name, avatar, school_grade, schema_version, client_created_at, version, created_at, updated_at) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, 0, ?, ? WHERE (SELECT COUNT(*) FROM profiles WHERE device_id = ?) < ?'
    ).bind(deviceId, profileId, s.columns.name, s.columns.avatar, s.columns.schoolGrade, s.schema, s.columns.created, now, now, deviceId, MAX_PROFILES));
  }
  for (const section of SECTIONS) {
    stmts.push(db.prepare(
      `INSERT INTO profile_data (device_id, profile_id, section, data, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${guard} ` +
      'ON CONFLICT(device_id, profile_id, section) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
    ).bind(deviceId, profileId, section, JSON.stringify(s.sections[section]), now, deviceId, profileId, base));
  }
  stmts.push(db.prepare(
    'UPDATE profiles SET name = ?, avatar = ?, school_grade = ?, schema_version = ?, client_created_at = ?, version = version + 1, updated_at = ? ' +
    'WHERE device_id = ? AND id = ? AND version = ?'
  ).bind(s.columns.name, s.columns.avatar, s.columns.schoolGrade, s.schema, s.columns.created, now, deviceId, profileId, base));
  // One transaction: the section writes and the version bump only happen if the stored version still equals baseVersion.
  const results = await db.batch(stmts);
  if (results[results.length - 1].meta.changes === 1) {
    return json(200, { id: profileId, version: base + 1, updatedAt: now, dataVersion: await dataVersion(env, deviceId) });
  }
  const current = await db.prepare('SELECT version FROM profiles WHERE device_id = ? AND id = ?').bind(deviceId, profileId).first();
  if (!current) throw base === 0 ? new HttpError(422, 'profile_limit') : new HttpError(404, 'profile_not_found');
  throw new HttpError(409, 'version_conflict', { currentVersion: current.version });
}

async function route(request, env, url) {
  const now = Date.now();
  const ip = await clientId(request);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;
  const allow = (...methods) => { if (!methods.includes(method)) throw new HttpError(405, 'method_not_allowed', {}, { Allow: methods.join(', ') }); };

  if (path === '/api/v1/devices') { allow('POST'); return register(request, env, ip, now); }

  const profileMatch = /^\/api\/v1\/profiles\/([^/]+)$/.exec(path);
  if (path !== '/api/v1/version' && path !== '/api/v1/profiles' && !profileMatch) throw new HttpError(404, 'not_found');

  if (profileMatch) {
    allow('GET', 'PUT');
    if (!ID_RE.test(profileMatch[1])) throw new HttpError(400, 'invalid_profile_id');
  } else allow('GET');
  const deviceId = await authenticate(request, env, ip, now);

  if (path === '/api/v1/version') {
    const rows = (await env.DB.prepare('SELECT id, version, updated_at FROM profiles WHERE device_id = ? AND version > 0 ORDER BY id').bind(deviceId).all()).results;
    return json(200, { dataVersion: await dataVersion(env, deviceId), profiles: rows.map(r => ({ id: r.id, version: r.version, updatedAt: r.updated_at })) });
  }
  if (path === '/api/v1/profiles') {
    return json(200, { dataVersion: await dataVersion(env, deviceId), profiles: await loadProfiles(env, deviceId) });
  }
  if (method === 'PUT') return saveProfile(request, env, deviceId, profileMatch[1], now);
  const found = (await loadProfiles(env, deviceId, profileMatch[1]))[0];
  if (!found) throw new HttpError(404, 'profile_not_found');
  return json(200, found);
}

export default {
  async fetch(request, env) {
    const cors = {};
    let res;
    try {
      // Browsers always send Origin on cross-origin requests; only APP_ORIGIN (one origin, or several comma-separated) may use this API from a page.
      // CORS only stops other sites' scripts: every data route still needs the device key.
      const origin = request.headers.get('Origin');
      if (origin !== null) {
        if (!env.APP_ORIGIN) throw new HttpError(500, 'not_configured');
        // APP_ORIGIN is one origin, or several separated by commas (exact matches only).
        if (!env.APP_ORIGIN.split(',').map(o => o.trim()).includes(origin)) throw new HttpError(403, 'origin_not_allowed');
        cors['Access-Control-Allow-Origin'] = origin;
        cors.Vary = 'Origin';
      }
      if (request.method === 'OPTIONS') {
        res = new Response(null, { status: 204, headers: origin === null ? {} : { 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' } });
      } else {
        res = await route(request, env, new URL(request.url));
      }
    } catch (e) {
      if (e instanceof HttpError) res = json(e.status, { error: e.code, ...e.extra }, e.headers);
      else { console.error('api error', e && e.name); res = json(500, { error: 'server_error' }); }   // never log request data or keys
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  }
};
