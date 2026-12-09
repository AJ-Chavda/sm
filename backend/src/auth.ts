/** Single sign-on from the existing portal, and this app's own session tokens.
 *
 *  The portal (where marshals already have an id and password) signs a short-lived JWT and redirects the browser to
 *  https://<this app>/sso#token=<JWT>. See docs/SSO.md for the exact contract. */
import crypto from 'node:crypto'
import type { RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import { DEV_LOGIN, SESSION_HOURS, SESSION_SECRET, SSO_AUDIENCE, SSO_ISSUER, SSO_MAX_AGE_S, SSO_SECRET, nowIso } from './config.js'
import * as db from './db.js'
import { ULBS } from './geo.js'
import { fail } from './http.js'

export type Role = 'sm' | 'state_admin'
export interface User { id: string; role: Role; ulb_code: string | null; name: string | null }
export interface Claims { sub: string; name: string; role: string; ulb_code?: string | null; mobile?: string | null; iat: number; exp: number; jti: string }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: User } }
}

/** Check the portal's token and return its claims. Throws 401/403 with a plain reason on any problem. */
export function verifySso(token: string): Claims {
  let c: Claims
  try {
    c = jwt.verify(token, SSO_SECRET, { algorithms: ['HS256'], audience: SSO_AUDIENCE, issuer: SSO_ISSUER }) as Claims
  } catch (e) {
    if (e instanceof jwt.TokenExpiredError) fail(401, 'Login link has expired. Open the app again from the portal.')
    return fail(401, `Login link is not valid (${(e as Error).message}).`)
  }
  for (const k of ['sub', 'role', 'iat', 'exp', 'jti', 'name'] as const) {
    if (c[k] === undefined || c[k] === null) fail(401, `Login link is not valid (missing "${k}").`)
  }
  if (c.exp - c.iat > SSO_MAX_AGE_S + 5) fail(401, 'Login link is valid for too long; the portal must use at most 5 minutes.')
  if (c.role !== 'sm' && c.role !== 'state_admin') fail(403, `Role "${c.role}" cannot use this app.`)
  if (c.role === 'sm' && !ULBS.has(String(c.ulb_code))) fail(403, `ULB code "${c.ulb_code}" is not known to this app.`)
  return c
}

/** Store the user, burn the token id, and return a session token for the app. */
export function loginFromClaims(c: Claims, oneTime = true) {
  const sub = String(c.sub), ulb = c.role === 'sm' ? String(c.ulb_code) : null
  db.tx(() => {
    if (oneTime) {
      if (db.one('SELECT 1 FROM sso_used WHERE jti=?', c.jti)) fail(401, 'This login link was already used. Open the app again from the portal.')
      db.run('INSERT INTO sso_used(jti, used_at) VALUES (?,?)', c.jti, nowIso())
    }
    db.run(`INSERT INTO users(id, name, role, ulb_code, mobile, last_login) VALUES (?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name, role=excluded.role, ulb_code=excluded.ulb_code,
            mobile=excluded.mobile, last_login=excluded.last_login`,
      sub, c.name, c.role, ulb, c.mobile ?? null, nowIso())
  })
  known.add(sub)
  return sessionFor(sub, c.role as Role, ulb, c.name)
}

export function sessionFor(uid: string, role: Role, ulb: string | null, name: string) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600
  const token = jwt.sign({ sub: uid, role, ulb, name, exp }, SESSION_SECRET, { algorithm: 'HS256' })
  return { token, expires: exp, user: { id: uid, name, role, ulb_code: ulb, ulb_name: ulb && ULBS.has(ulb) ? ULBS.get(ulb)!.n : null } }
}

/** Users whose row is known to exist (see ensureUser). */
export const known = new Set<string>()

/** A valid session whose user row is missing (database restored / rebuilt after the login) would break every insert
 *  that references users. Recreate the row from the signed session instead of failing with a 500. */
function ensureUser(u: User) {
  if (known.has(u.id)) return
  db.run('INSERT OR IGNORE INTO users(id, name, role, ulb_code, last_login) VALUES (?,?,?,?,?)', u.id, u.name || u.id, u.role, u.ulb_code, nowIso())
  known.add(u.id)
}

export const signedIn: RequestHandler = (req, _res, next) => {
  const h = req.get('authorization') ?? ''
  if (!h.startsWith('Bearer ')) fail(401, 'Not signed in.')
  let s: { sub: string; role: Role; ulb?: string | null; name?: string }
  try {
    s = jwt.verify(h.slice(7), SESSION_SECRET, { algorithms: ['HS256'] }) as typeof s
  } catch (e) {
    if (e instanceof jwt.TokenExpiredError) fail(401, 'Session expired. Open the app again from the portal.')
    return fail(401, 'Not signed in.')
  }
  req.user = { id: s.sub, role: s.role, ulb_code: s.ulb ?? null, name: s.name ?? null }
  ensureUser(req.user)
  next()
}

const role = (r: Role, msg: string): RequestHandler => (req, res, next) =>
  signedIn(req, res, () => { if (req.user!.role !== r) fail(403, msg); next() })

export const marshal = role('sm', 'Only Swachhta Marshals can do this.')
export const stateAdmin = role('state_admin', 'State office access only.')

/** Development only: make a token exactly like the portal would. Used by /api/dev/login and tools/make-sso-token.ts. */
export function devToken(role: Role, ulbCode: string | null, name: string): string {
  if (!DEV_LOGIN) fail(404)
  const now = Math.floor(Date.now() / 1000)
  return jwt.sign({ iss: SSO_ISSUER, aud: SSO_AUDIENCE, sub: `dev-${role}-${ulbCode || 'state'}`, name, role, ulb_code: ulbCode,
    iat: now, exp: now + 120, jti: crypto.randomUUID().replace(/-/g, '') }, SSO_SECRET, { algorithm: 'HS256' })
}
