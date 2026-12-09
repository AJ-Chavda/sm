/** Place lists for a ULB: GVPs, high footfall areas (HFA) and public toilets, plus the ULB master.
 *
 *  Source order for each list
 *    1. the portal (PORTAL_URL), cached in memory for PORTAL_TTL_S;
 *    2. the last good portal answer saved in CACHE_DIR (portal down / slow);
 *    3. files in data/ (gvps.json = SSK snapshot, footfall.json, toilets.json = Toilet_Location_ULB_wise.xlsx).
 *  Toilets come from data/toilets.json unless PORTAL_TOILETS=1.
 *
 *  The portal contract (URLs, fields, auth) is in docs/PORTAL_API.md. The normalisers below are lenient about field
 *  names so small differences on the portal side do not break the app, but the documented names are the contract. */
import fs from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import { CACHE_DIR, DATA_DIR, DEV_LOGIN, FOOTFALL_FILE, PORTAL_API_KEY, PORTAL_TIMEOUT_S, PORTAL_TOILETS, PORTAL_TTL_S,
  PORTAL_URL, nowIso } from './config.js'
import { GVP_AS_OF, GVPS_BY_ULB, ULBS, inside, readJson } from './geo.js'
import { fail, str } from './http.js'

export const KINDS = ['gvps', 'footfall', 'toilets'] as const
export type Kind = typeof KINDS[number]
type Raw = Record<string, any>

export interface Gvp { id: string; key: string; name: string; lat: number; lng: number; status: 'P' | 'C'; reported: string; inside_ulb: boolean }
export interface Toilet { id: string; key: string; name: string; ward: string; address: string; type: string; lat: number; lng: number; inside_ulb: boolean }
export interface Place { id: string; key: string; name: string; category: string; lat: number; lng: number; inside_ulb: boolean }
export interface PlaceList<T = any> { items: T[]; as_of: string; source: 'portal' | 'portal-cache' | 'file'; note: string; error?: string }

/** Settings the portal code reads; tests may change them. */
export const opts = {
  url: PORTAL_URL,
  cacheDir: CACHE_DIR,
  toilets: PORTAL_TOILETS,
  http: httpGet as (p: string, params?: Record<string, string>) => Promise<unknown>,
}

// ---------------------------------------------------------------- local files (fallback)
const group = (items: Raw[]) => {
  const m = new Map<string, Raw[]>()
  for (const x of items) { const k = String(x.ulb); m.set(k, [...(m.get(k) ?? []), x]) }
  return m
}
const TOILETS = readJson<Raw>(path.join(DATA_DIR, 'toilets.json'), {})
const TOILETS_BY_ULB = group(TOILETS.toilets ?? [])
const FOOT = readJson<Raw>(FOOTFALL_FILE, {})
const FOOT_BY_ULB = group(FOOT.places ?? [])

function local(kind: Kind, ulb: string): PlaceList {
  if (kind === 'gvps') return { items: (GVPS_BY_ULB.get(ulb) ?? []).map(g => gvp(g, ulb)), as_of: GVP_AS_OF, source: 'file', note: 'SSK snapshot (data/gvps.json)' }
  if (kind === 'toilets') return { items: (TOILETS_BY_ULB.get(ulb) ?? []).map(t => toilet(t, ulb)), as_of: TOILETS.as_of ?? '', source: 'file', note: TOILETS.source ?? 'data/toilets.json' }
  return { items: (FOOT_BY_ULB.get(ulb) ?? []).map(p => place(p, ulb)), as_of: FOOT.as_of ?? '', source: 'file', note: FOOT.source ?? 'data/footfall.json' }
}

// ---------------------------------------------------------------- normalisers (portal or file -> app shape)
function f(x: Raw, names: string[], def?: unknown): any {
  for (const n of names) if (x[n] !== undefined && x[n] !== null && x[n] !== '') return x[n]
  return def
}

function ll(x: Raw): [number, number] {
  const lat = Number(f(x, ['lat', 'latitude', 'Latitude'])), lng = Number(f(x, ['lng', 'lon', 'long', 'longitude', 'Longitude']))
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new TypeError('no coordinates')
  return [lat, lng]
}

const ins = (ulb: string, lat: number, lng: number, given?: unknown) =>
  given !== undefined && given !== null ? Boolean(given) : ULBS.has(ulb) && inside(ULBS.get(ulb)!, lat, lng)

const need = (v: unknown, what: string) => { if (v === undefined) throw new TypeError(`no ${what}`); return String(v) }

function gvp(x: Raw, ulb: string): Gvp {
  const [lat, lng] = ll(x)
  const st = String(f(x, ['status', 'gvp_status'], 'P')).trim().toLowerCase()
  const id = need(f(x, ['id', 'gvp_id', 'code']), 'id')
  return { id, key: `${ulb}:${id}`, name: String(f(x, ['name', 'title', 'location'], id)), lat, lng,
    status: ['c', 'cleaned', 'clean', 'closed', 'resolved', 'eliminated'].includes(st) ? 'C' : 'P',
    reported: String(f(x, ['reported', 'reported_on', 'created_at'], '')).slice(0, 10), inside_ulb: ins(ulb, lat, lng, x.inside_ulb) }
}

function toilet(x: Raw, ulb: string): Toilet {
  const [lat, lng] = ll(x)
  const id = need(f(x, ['id', 'toilet_id', 'Toilet ID']), 'id')
  return { id, key: `${ulb}:T:${id}`, name: String(f(x, ['name', 'address', 'Address'], id)), ward: String(f(x, ['ward', 'Ward'], '')),
    address: String(f(x, ['address', 'Address'], '')), type: id.length > 9 && /^\d{6}/.test(id) ? id.slice(6, 9) : String(f(x, ['type'], '')),
    lat, lng, inside_ulb: ins(ulb, lat, lng, x.inside_ulb) }
}

function place(x: Raw, ulb: string): Place {
  const [lat, lng] = ll(x)
  const id = String(f(x, ['id', 'place_id', 'code'], `${lat.toFixed(5)},${lng.toFixed(5)}`))
  return { id, key: `${ulb}:H:${id}`, name: String(f(x, ['name', 'title'], 'High footfall area')),
    category: String(f(x, ['category', 'type', 'sub'], '')), lat, lng, inside_ulb: ins(ulb, lat, lng, x.inside_ulb) }
}

const NORM: Record<Kind, (x: Raw, ulb: string) => unknown> = { gvps: gvp, toilets: toilet, footfall: place }

// ---------------------------------------------------------------- portal
async function httpGet(p: string, params?: Record<string, string>): Promise<unknown> {
  const url = opts.url + p + (params ? '?' + new URLSearchParams(params) : '')
  const r = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'swachhta-marshal-app/1.0', ...(PORTAL_API_KEY ? { Authorization: `Bearer ${PORTAL_API_KEY}` } : {}) },
    signal: AbortSignal.timeout(PORTAL_TIMEOUT_S * 1000),
  })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}

function itemsOf(body: unknown): [Raw[], string] {
  if (Array.isArray(body)) return [body, '']
  const b = (body ?? {}) as Raw
  return [b.items || b.data || [], String(b.as_of || '')]
}

async function fromPortal(kind: Kind, ulb: string): Promise<PlaceList> {
  const [raw, asOf] = itemsOf(await opts.http(`/${kind}`, { ulb_code: ulb }))
  const items: unknown[] = []
  for (const x of raw) {
    try { items.push(NORM[kind](x, ulb)) } catch { /* a row without usable coordinates is skipped, not fatal */ }
  }
  return { items, as_of: asOf || nowIso(), source: 'portal', note: opts.url }
}

const mem = new Map<string, [number, any]>()
export const clearCache = () => mem.clear()
const disk = (kind: string, ulb: string) => path.join(opts.cacheDir, `${kind}-${ulb}.json`)

/** {items, as_of, source: portal | portal-cache | file, note, error?} for one ULB. */
export async function places<T = any>(kind: Kind, ulb: string, fresh = false): Promise<PlaceList<T>> {
  const usePortal = opts.url && (kind !== 'toilets' || opts.toilets)
  if (!usePortal) return local(kind, ulb)
  const k = `${kind}|${ulb}`
  const hit = mem.get(k)
  if (hit && !fresh && Date.now() - hit[0] < PORTAL_TTL_S * 1000) return hit[1]
  let out: PlaceList
  try {
    out = await fromPortal(kind, ulb)
    fs.mkdirSync(opts.cacheDir, { recursive: true })
    fs.writeFileSync(disk(kind, ulb), JSON.stringify(out), 'utf8')
  } catch (e) {
    const saved = readJson<PlaceList | null>(disk(kind, ulb), null)
    out = { ...(saved ? { ...saved, source: 'portal-cache' as const } : local(kind, ulb)), error: `Portal not reachable: ${(e as Error).message}` }
  }
  mem.set(k, [Date.now(), out])
  return out
}

export interface UlbInfo { name: string; district: string }

/** ULB code -> {name, district} from the portal when configured (names follow the portal), else the boundary file. */
export async function ulbMaster(): Promise<Map<string, UlbInfo>> {
  const loc = new Map([...ULBS].map(([c, u]) => [c, { name: u.n, district: u.d }]))
  if (!opts.url) return loc
  const hit = mem.get('ulbs|')
  if (hit && Date.now() - hit[0] < PORTAL_TTL_S * 1000) return hit[1]
  try {
    const [raw] = itemsOf(await opts.http('/ulbs'))
    for (const x of raw) {
      const code = String(f(x, ['ulb_code', 'code']))
      if (ULBS.has(code)) loc.set(code, { name: String(f(x, ['name', 'ulb_name'])), district: String(f(x, ['district'], '')) })  // needs a boundary
    }
  } catch { /* portal down: the boundary file names */ }
  mem.set('ulbs|', [Date.now(), loc])
  return loc
}

export const status = () => ({
  portal_url: opts.url || null, toilets_from: opts.url && opts.toilets ? 'portal' : 'file',
  toilets_file: { as_of: TOILETS.as_of, source: TOILETS.source, n: (TOILETS.toilets ?? []).length },
  gvps_file_as_of: GVP_AS_OF, footfall_file_n: (FOOT.places ?? []).length,
})

// ---------------------------------------------------------------- DEV ONLY: a stand-in portal serving the local files
// Lets the whole portal path be tested before the real portal API exists:
//   DEV_LOGIN=1 PORTAL_URL=http://127.0.0.1:8010/mock-portal PORTAL_API_KEY=dev-portal-key
export const mock = Router()
mock.use((req, _res, next) => {
  if (!DEV_LOGIN) fail(404)
  if (req.get('authorization') !== 'Bearer dev-portal-key') fail(401, 'bad portal key')
  next()
})
const ulbParam = (q: unknown) => str(q as Raw, 'ulb_code', { required: true })
mock.get('/ulbs', (_req, res) => { res.json({ items: [...ULBS].map(([c, u]) => ({ ulb_code: c, name: u.n, district: u.d })) }) })
mock.get('/gvps', (req, res) => {
  res.json({ as_of: GVP_AS_OF, items: (GVPS_BY_ULB.get(ulbParam(req.query)) ?? []).map(g => ({ id: g.id, name: g.id, lat: g.lat, lng: g.lng,
    status: g.status, reported_on: g.reported ?? '' })) })
})
mock.get('/footfall', (req, res) => { res.json({ as_of: FOOT.as_of ?? '', items: FOOT_BY_ULB.get(ulbParam(req.query)) ?? [] }) })
mock.get('/toilets', (req, res) => { res.json({ as_of: TOILETS.as_of ?? '', items: TOILETS_BY_ULB.get(ulbParam(req.query)) ?? [] }) })
