-- Math Quiz cloud backup API. Run with: wrangler d1 migrations apply math-quiz-profiles --remote --config api/wrangler.jsonc

-- A device key is the only credential. Only its SHA-256 hash is stored, never the key itself.
CREATE TABLE devices (
  id         TEXT PRIMARY KEY,
  key_hash   TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,   -- ms since epoch
  revoked_at INTEGER
);

-- One row per profile per device. `version` starts at 0 only inside the creating transaction and is
-- bumped by 1 on every accepted save (optimistic concurrency). Summing a device's versions gives its
-- monotonic data version, because profiles are never deleted by this API.
CREATE TABLE profiles (
  device_id         TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  id                TEXT NOT NULL,            -- the app's own profile id (store.js)
  name              TEXT NOT NULL,
  avatar            TEXT NOT NULL,
  school_grade      INTEGER,
  schema_version    INTEGER NOT NULL,         -- store.js SCHEMA the client saved with
  client_created_at INTEGER NOT NULL DEFAULT 0,
  version           INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (device_id, id)
) WITHOUT ROWID;

-- The rest of a profile, one JSON document per section:
--   progress  totals, bests, history, lastSetup   (quiz progress)
--   stickers  stickers, icon                      (sticker collection)
--   trophies  trophies                            (achievements)
--   rewards   earned/redeemed minutes, pending, session, earnTx, redeemTx, adjustTx, settled (screen time + history)
--   playzone  personal bests, usage log, saved design
CREATE TABLE profile_data (
  device_id  TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  section    TEXT NOT NULL CHECK (section IN ('progress', 'stickers', 'trophies', 'rewards', 'playzone')),
  data       TEXT NOT NULL CHECK (json_valid(data)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, profile_id, section),
  FOREIGN KEY (device_id, profile_id) REFERENCES profiles(device_id, id) ON DELETE CASCADE
) WITHOUT ROWID;

-- Fixed-window counters for registration, failed-auth and per-device request limits.
CREATE TABLE rate_limits (
  bucket       TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
) WITHOUT ROWID;
