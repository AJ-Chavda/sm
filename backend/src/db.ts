/** SQLite storage. One file, WAL mode; fine for one marshal per ULB (about 170 users).
 *  For a bigger rollout the same schema moves to PostgreSQL unchanged (see docs/DEVELOPER.md). */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { DATA_DIR, DB_PATH } from './config.js'
import { readJson } from './geo.js'

export type DB = Database.Database
export type Row = Record<string, any>

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,            -- portal user id ("sub" in the SSO token)
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('sm', 'state_admin')),
  ulb_code    TEXT,                        -- required for role 'sm'
  mobile      TEXT,
  last_login  TEXT
);

-- SSO tokens already used (one-time use: stops a copied link being replayed)
CREATE TABLE IF NOT EXISTS sso_used (jti TEXT PRIMARY KEY, used_at TEXT NOT NULL);

-- one duty per marshal per day: start and stop
CREATE TABLE IF NOT EXISTS duties (
  id           INTEGER PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  ulb_code     TEXT NOT NULL,
  date         TEXT NOT NULL,              -- YYYY-MM-DD, India time
  start_at     TEXT NOT NULL,
  start_lat    REAL, start_lng REAL, start_acc REAL, start_inside INTEGER,
  stop_at      TEXT,
  stop_lat     REAL, stop_lng REAL, stop_acc REAL, stop_inside INTEGER,
  dist_m       REAL NOT NULL DEFAULT 0,    -- route length from the GPS track
  UNIQUE (user_id, date)
);

CREATE TABLE IF NOT EXISTS track (
  duty_id  INTEGER NOT NULL REFERENCES duties(id),
  t        TEXT NOT NULL,
  lat      REAL NOT NULL, lng REAL NOT NULL, acc REAL
);
CREATE INDEX IF NOT EXISTS track_duty ON track(duty_id, t);

-- the random GVPs and toilets given to a ULB for a day, and what the marshal found
CREATE TABLE IF NOT EXISTS assignments (
  id          INTEGER PRIMARY KEY,
  ulb_code    TEXT NOT NULL,
  date        TEXT NOT NULL,
  slot        INTEGER NOT NULL,            -- 1, 2, ... (GVPs first, then toilets)
  kind        TEXT NOT NULL CHECK (kind IN ('gvp_pending', 'gvp_cleaned', 'point', 'toilet')),
  ref_key     TEXT,                        -- "<ulb>:<gvp id>" or "<ulb>:T:<toilet id>"; NULL for random points
  ref_id      TEXT,                        -- GVP id / toilet id as on the portal / Excel
  lat         REAL NOT NULL, lng REAL NOT NULL,
  label       TEXT NOT NULL,
  info        TEXT,                        -- JSON: address, ward, reported date ... (shown to the marshal)
  -- result
  status      TEXT CHECK (status IN ('cleaned', 'garbage', 'clean', 'dirty')),  -- GVP: cleaned/garbage; toilet: clean/dirty
  checks      TEXT,                        -- toilet: JSON list of checklist items found OK
  remark      TEXT,
  photo_id    TEXT,
  done_at     TEXT,
  done_by     TEXT,
  dist_m      REAL,                        -- photo distance from the place
  verified    INTEGER,                     -- 1 = photo within GVP_RADIUS_M with good GPS
  UNIQUE (ulb_code, date, slot)
);

-- other inspections (SBM letter objectives), same fields as the field tool
CREATE TABLE IF NOT EXISTS inspections (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  ulb_code    TEXT NOT NULL,
  date        TEXT NOT NULL,
  t           TEXT NOT NULL,
  lat REAL, lng REAL, acc REAL, inside INTEGER,
  objective   TEXT NOT NULL,               -- gvp | d2d | vc | legacy | swm (= bulk waste generator)
  place       TEXT,
  status      TEXT NOT NULL,               -- ok | mixed | bad
  violations  TEXT,                        -- JSON list
  fine        REAL DEFAULT 0,              -- administrative charge, Rs (old clients; fines table now)
  receipt     TEXT,
  plastic_kg  REAL DEFAULT 0,
  remark      TEXT,
  photo_id    TEXT
);
CREATE INDEX IF NOT EXISTS insp_day ON inspections(date, ulb_code);

CREATE TABLE IF NOT EXISTS photos (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL,
  ulb_code  TEXT NOT NULL,
  date      TEXT NOT NULL,
  t         TEXT NOT NULL,
  lat REAL, lng REAL, acc REAL, inside INTEGER, edge_m REAL,
  path      TEXT NOT NULL,                 -- relative to PHOTO_DIR
  bytes     INTEGER,
  sha256    TEXT,                          -- same picture uploaded twice is refused
  taken_at  TEXT,                          -- phone time when the shutter was pressed
  w INTEGER, h INTEGER
);
CREATE INDEX IF NOT EXISTS photos_hash ON photos(sha256);

-- fines (administrative charges) with proof; marshals cannot edit or delete, the state office reviews
CREATE TABLE IF NOT EXISTS fines (
  id               TEXT PRIMARY KEY,
  client_id        TEXT UNIQUE,            -- id made on the phone: a retried upload returns the same record
  user_id          TEXT NOT NULL,
  ulb_code         TEXT NOT NULL,
  date             TEXT NOT NULL,          -- India date of taken_at
  taken_at         TEXT NOT NULL,          -- phone time of the evidence photo
  received_at      TEXT NOT NULL,          -- server time of upload
  lat REAL NOT NULL, lng REAL NOT NULL, acc REAL NOT NULL, inside INTEGER, edge_m REAL,
  offence_code     TEXT NOT NULL,
  offence_name     TEXT NOT NULL,
  amount           REAL NOT NULL,
  offender_name    TEXT NOT NULL,
  offender_mobile  TEXT,
  offender_type    TEXT,                   -- individual / shop / vendor / BWG / institution / other
  place            TEXT,                   -- shop name, landmark, address
  payment_mode     TEXT NOT NULL CHECK (payment_mode IN ('cash', 'upi', 'echallan')),  -- new fines: cash only
  receipt_no       TEXT NOT NULL DEFAULT '',  -- '' when amount is 0 (e.g. plastic seized, no charge)
  evidence_photo_id TEXT NOT NULL,
  receipt_photo_id TEXT,                     -- NULL when amount is 0
  plastic_kg       REAL NOT NULL DEFAULT 0,  -- single-use plastic / material seized
  remark           TEXT,
  flags            TEXT NOT NULL DEFAULT '[]', -- JSON list of {code, text} raised by the server checks
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by      TEXT, reviewed_at TEXT, review_note TEXT
);
CREATE INDEX IF NOT EXISTS fines_day ON fines(date, ulb_code);
CREATE UNIQUE INDEX IF NOT EXISTS fines_receipt2 ON fines(ulb_code, receipt_no) WHERE receipt_no != '';

CREATE TABLE IF NOT EXISTS fine_rates (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, min REAL NOT NULL, max REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0, updated_by TEXT, updated_at TEXT
);

-- every change to a fine (created, approved, rejected) with who and when
CREATE TABLE IF NOT EXISTS fine_audit (
  id INTEGER PRIMARY KEY, fine_id TEXT NOT NULL, t TEXT NOT NULL, user_id TEXT NOT NULL, action TEXT NOT NULL, note TEXT
);
`

const part = (from: string, to: string) => SCHEMA.slice(SCHEMA.indexOf(from), SCHEMA.indexOf(to))

export function openDb(file = DB_PATH): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const c = new Database(file, { timeout: 15000 })
  c.pragma('journal_mode = WAL')
  c.pragma('foreign_keys = ON')
  return c
}

const tableSql = (c: DB, name: string): string =>
  (c.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(name) as Row | undefined)?.sql ?? ''

/** Bring a database made by an older version up to date. Safe to run on every start. */
function migrate(c: DB) {
  const sql = tableSql(c, 'assignments')
  if (sql && !sql.includes("'toilet'")) {  // v1.0: 2 GVPs, no toilets
    c.exec('ALTER TABLE assignments RENAME TO assignments_v1;'
      + part('CREATE TABLE IF NOT EXISTS assignments', '-- other inspections')
      + `INSERT INTO assignments(id,ulb_code,date,slot,kind,ref_key,ref_id,lat,lng,label,status,remark,photo_id,done_at,done_by,dist_m,verified)
           SELECT id,ulb_code,date,slot,kind,gvp_key,gvp_id,lat,lng,label,status,remark,photo_id,done_at,done_by,dist_m,verified FROM assignments_v1;
         DROP TABLE assignments_v1;`)
  }
  const fsql = tableSql(c, 'fines')
  if (fsql && !fsql.includes('plastic_kg')) {  // v1.1 fines: receipt always required, no plastic field
    const old = (c.prepare('PRAGMA table_info(fines)').all() as Row[]).map(r => r.name).join(',')
    c.exec('DROP INDEX IF EXISTS fines_receipt; DROP INDEX IF EXISTS fines_day; ALTER TABLE fines RENAME TO fines_v11;'
      + part('CREATE TABLE IF NOT EXISTS fines (', 'CREATE INDEX IF NOT EXISTS fines_day')
      + `INSERT INTO fines(${old}) SELECT ${old} FROM fines_v11; DROP TABLE fines_v11;`)
  }
  const cols = new Set((c.prepare('PRAGMA table_info(photos)').all() as Row[]).map(r => r.name))
  for (const [col, typ] of [['sha256', 'TEXT'], ['taken_at', 'TEXT'], ['w', 'INTEGER'], ['h', 'INTEGER']]) {
    if (cols.size && !cols.has(col)) c.exec(`ALTER TABLE photos ADD COLUMN ${col} ${typ}`)  // (no columns = table not made yet)
  }
}

function seedRates(c: DB) {
  if ((c.prepare('SELECT COUNT(*) n FROM fine_rates').get() as Row).n) return
  const rates = readJson<{ rates: { code: string; name: string; min?: number; max?: number }[] }>(path.join(DATA_DIR, 'fine_rates.json')).rates
  const ins = c.prepare('INSERT INTO fine_rates(code,name,min,max,sort) VALUES (?,?,?,?,?)')
  rates.forEach((r, i) => ins.run(r.code, r.name, r.min ?? 0, r.max ?? 0, i))
}

export function initDb(c: DB) {
  c.transaction(() => {
    c.exec(SCHEMA.slice(0, SCHEMA.indexOf('-- the random GVPs')))  // tables before assignments
    migrate(c)
    c.exec(SCHEMA)
    seedRates(c)
  })()
}

let _db: DB | null = null

/** The app's database connection (opened and brought up to date on first use). */
export function db(): DB {
  if (!_db) {
    _db = openDb()
    initDb(_db)
  }
  return _db
}

/** SQLite cannot bind booleans or undefined. */
const bind = (args: unknown[]) => args.map(a => a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a)

export const rows = <T = Row>(sql: string, ...args: unknown[]): T[] => db().prepare(sql).all(...bind(args)) as T[]
export const one = <T = Row>(sql: string, ...args: unknown[]): T | undefined => db().prepare(sql).get(...bind(args)) as T | undefined
export const run = (sql: string, ...args: unknown[]) => db().prepare(sql).run(...bind(args))
/** Run fn in one transaction (all or nothing). fn must not await. */
export const tx = <T>(fn: () => T): T => db().transaction(fn)()
