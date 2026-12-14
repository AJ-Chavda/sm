/** Sign-in and this app's session tokens.
 *
 *  There is no password and no portal link: on the login page the user picks the state office or a ULB, and gets a
 *  session for that role. Anyone who can open the app can sign in as any ULB, so run it only where that is acceptable. */
import type { RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import { SESSION_HOURS, SESSION_SECRET, nowIso } from './config.js'
import * as db from './db.js'
import { ULBS } from './geo.js'
import { fail } from './http.js'

export type Role = 'sm' | 'state_admin'
export interface User { id: string; role: Role; ulb_code: string | null; name: string | null }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: User } }
}

/** Sign in as the marshal of a ULB (one account per ULB) or as the state office. */
export function login(role: Role, ulbCode: string | null) {
  if (role !== 'sm' && role !== 'state_admin') fail(422, 'Choose marshal or state office.')
  const ulb = role === 'sm' ? String(ulbCode ?? '') : null
  if (ulb !== null && !ULBS.has(ulb)) fail(422, 'Choose a ULB from the list.')
  const id = ulb ? `sm-${ulb}` : 'state'
  const name = ulb ? `Marshal · ${ULBS.get(ulb)!.n}` : 'State Office'
  db.run(`INSERT INTO users(id, name, role, ulb_code, mobile, last_login) VALUES (?,?,?,?,NULL,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, role=excluded.role, ulb_code=excluded.ulb_code, last_login=excluded.last_login`,
    id, name, role, ulb, nowIso())
  known.add(id)
  return sessionFor(id, role, ulb, name)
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
    if (e instanceof jwt.TokenExpiredError) fail(401, 'Session expired. Please sign in again.')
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
