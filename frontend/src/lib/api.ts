import type { User } from './types'

/** Session from /api/auth/login, kept in this browser until it expires. */
export interface Session { token: string; expires: number; user: User }
const KEY = 'smSession'

export function getSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null') as Session | null
    return s && s.expires * 1000 > Date.now() ? s : null
  } catch { return null }
}
export const setSession = (s: Session) => localStorage.setItem(KEY, JSON.stringify(s))
export const clearSession = () => localStorage.removeItem(KEY)

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

async function handle<T>(r: Response): Promise<T> {
  if (r.ok) return r.headers.get('content-type')?.includes('json') ? r.json() : (r.blob() as Promise<T>)
  let msg = `Error ${r.status}`
  try { const j = await r.json(); msg = j.error || j.detail?.[0]?.msg || msg } catch { /* not JSON */ }
  if (r.status === 401) { clearSession(); window.dispatchEvent(new Event('sm:signed-out')) }
  throw new ApiError(r.status, msg)
}

const auth = (): Record<string, string> => { const s = getSession(); return s ? { Authorization: `Bearer ${s.token}` } : {} }

export function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  return fetch(path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { ...auth(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(r => handle<T>(r))
}

export function apiForm<T>(path: string, form: FormData): Promise<T> {
  return fetch(path, { method: 'POST', headers: auth(), body: form }).then(r => handle<T>(r))
}

/** Photos need the session header, so they are fetched as blobs and shown via object URLs. */
const photoCache = new Map<string, Promise<string>>()
export function photoUrl(id: string): Promise<string> {
  let p = photoCache.get(id)
  if (!p) {
    p = fetch(`/api/photos/${id}`, { headers: auth() }).then(r => { if (!r.ok) throw new Error('photo'); return r.blob() }).then(b => URL.createObjectURL(b))
    photoCache.set(id, p)
    p.catch(() => photoCache.delete(id))
  }
  return p
}
