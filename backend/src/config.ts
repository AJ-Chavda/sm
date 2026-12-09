/** Settings, read from environment variables (see docs/DEPLOY.md). Defaults are for local development only. */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
/** backend/ (works from src/ with tsx and from dist/src/ after the build) */
export const BASE = path.basename(path.dirname(here)) === 'dist' ? path.resolve(here, '../..') : path.resolve(here, '..')

const env = (name: string, def = '') => process.env[name] ?? def
const num = (name: string, def: number) => {
  const v = Number(env(name, String(def)))
  if (!Number.isFinite(v)) throw new Error(`${name} must be a number`)
  return v
}

// Shared secret the portal uses to sign SSO tokens (HS256). Must be set in production.
export const SSO_SECRET = env('SSO_SECRET', 'dev-sso-secret-change-me')
export const SSO_ISSUER = env('SSO_ISSUER', 'swachhta-portal')          // expected "iss" claim
export const SSO_AUDIENCE = env('SSO_AUDIENCE', 'swachhta-marshal-app')  // expected "aud" claim
export const SSO_MAX_AGE_S = num('SSO_MAX_AGE_S', 300)                  // a portal token is valid for at most 5 minutes

// Signs this app's own session tokens. Must be set (and different from SSO_SECRET) in production.
export const SESSION_SECRET = env('SESSION_SECRET', 'dev-session-secret-change-me')
export const SESSION_HOURS = num('SESSION_HOURS', 14)

// Development login page (/dev-login): sign in as any ULB's marshal or as state admin. NEVER enable in production.
export const DEV_LOGIN = env('DEV_LOGIN', '0') === '1'

export const HOST = env('HOST', '127.0.0.1')
export const PORT = num('PORT', 8010)
export const DB_PATH = path.resolve(env('DB_PATH', path.join(BASE, 'storage', 'sm.db')))
export const PHOTO_DIR = path.resolve(env('PHOTO_DIR', path.join(BASE, 'storage', 'photos')))
export const DATA_DIR = path.resolve(env('DATA_DIR', path.join(BASE, 'data')))
export const FRONTEND_DIR = path.resolve(env('FRONTEND_DIR', path.join(BASE, '..', 'frontend', 'dist')))

// The portal the marshals already use. When PORTAL_URL is set, GVPs, high footfall areas, ULBs (and toilets, if the
// portal has them) are fetched from it (see docs/PORTAL_API.md). When it is empty, or the portal is down, the files in
// data/ are used (the last good portal answer is kept in storage/portal_cache/ and used before the files).
export const PORTAL_URL = env('PORTAL_URL').replace(/\/+$/, '')
export const PORTAL_API_KEY = env('PORTAL_API_KEY')
export const PORTAL_TIMEOUT_S = num('PORTAL_TIMEOUT_S', 8)
export const PORTAL_TTL_S = num('PORTAL_TTL_S', 900)          // re-fetch a ULB's lists at most every 15 minutes
export const PORTAL_TOILETS = env('PORTAL_TOILETS', '0') === '1' // 1 = toilets also from the portal; 0 = data/toilets.json (Excel)
export const CACHE_DIR = path.resolve(env('CACHE_DIR', path.join(BASE, 'storage', 'portal_cache')))
export const FOOTFALL_FILE = path.resolve(env('FOOTFALL_FILE', path.join(BASE, 'data', 'footfall.json')))

// Field rules
export const GVPS_PER_DAY = num('GVPS_PER_DAY', 5)        // random GVPs each marshal must photograph per day
export const TOILETS_PER_DAY = num('TOILETS_PER_DAY', 2)  // random public toilets each marshal must check per day
export const COOLDOWN_DAYS = num('COOLDOWN_DAYS', 7)      // avoid re-assigning a place picked in the last N days
export const GVP_RADIUS_M = num('GVP_RADIUS_M', 50)       // photo must be within this distance of the place to count
export const NEED_ACC_M = num('NEED_ACC_M', 10)           // GPS accuracy required for a photo
export const MAX_PHOTO_MB = num('MAX_PHOTO_MB', 12)
export const MIN_PHOTO_PX = num('MIN_PHOTO_PX', 480)      // shorter side; blocks thumbnails / screenshots of photos

// Fines (anti-false-data rules; see docs/FINES.md)
export const FINE_MAX_AGE_H = num('FINE_MAX_AGE_H', 48)   // a fine photo older than this is refused
export const FINE_ROUTE_M = num('FINE_ROUTE_M', 300)      // flag if no route point this close within ±15 min
export const FINE_BURST_N = num('FINE_BURST_N', 4)        // flag if this many fines within 10 min
export const FINE_DAY_CAP = num('FINE_DAY_CAP', 30)       // flag every fine above this count per marshal per day

// ---------------------------------------------------------------- time (all dates and times are India time, +05:30)
const IST_MS = 5.5 * 3600_000

/** "2026-12-09T11:53:20+05:30" */
export function istIso(ms = Date.now()): string {
  return new Date(Math.floor(ms / 1000) * 1000 + IST_MS).toISOString().slice(0, 19) + '+05:30'
}
export const nowIso = () => istIso()
export const todayIst = () => istIso().slice(0, 10)

/** Milliseconds from an ISO time; a time without offset is India time. Throws on a bad value. */
export function parseTime(s: string): number {
  const t = String(s ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}/.test(t)) throw new RangeError('bad time')
  const withTz = /T.*(Z|[+-]\d{2}:?\d{2})$/.test(t) ? t : (t.length === 10 ? t + 'T00:00:00' : t) + '+05:30'
  const ms = Date.parse(withTz)
  if (Number.isNaN(ms)) throw new RangeError('bad time')
  return ms
}

/** "YYYY-MM-DD" plus n days */
export function addDays(day: string, n: number): string {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** true for a real calendar date "YYYY-MM-DD" */
export function isDay(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s
}
