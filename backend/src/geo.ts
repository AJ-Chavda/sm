/** ULB boundaries and the GVP snapshot, loaded once from data/*.json, plus the geometry the rules need. */
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './config.js'

type Ring = [number, number][]          // [lng, lat] points
type Polygon = Ring[]                    // outer ring, then holes

export interface Ulb {
  c: string; n: string; d: string; z: string; t?: string
  g: Polygon[]
  bb: [number, number, number, number]  // minLng, minLat, maxLng, maxLat
}

export interface FileGvp {
  id: string; ulb: string; lat: number; lng: number; status: 'P' | 'C'; reported?: string; inside_ulb?: boolean
  key: string                            // "<ulb>:<id>" (GVP ids are only unique within a ULB)
}

export function readJson<T = any>(file: string, fallback?: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if (fallback !== undefined) return fallback
    throw e
  }
}

function bbox(u: Ulb): Ulb['bb'] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity
  for (const p of u.g) for (const [x, y] of p[0]) {
    if (x < a) a = x; if (x > c) c = x
    if (y < b) b = y; if (y > d) d = y
  }
  return [a, b, c, d]
}

/** code -> ULB, in file order */
export const ULBS = new Map<string, Ulb>()
for (const u of readJson<Ulb[]>(path.join(DATA_DIR, 'ulbs.json'))) {
  u.bb = bbox(u)
  ULBS.set(u.c, u)
}

const g = readJson<{ as_of?: string; gvps: Omit<FileGvp, 'key'>[] }>(path.join(DATA_DIR, 'gvps.json'))
export const GVP_AS_OF = g.as_of ?? ''
export const GVPS_BY_ULB = new Map<string, FileGvp[]>()
for (const x of g.gvps) {
  const gv = { ...x, key: `${x.ulb}:${x.id}` } as FileGvp
  const list = GVPS_BY_ULB.get(gv.ulb) ?? []
  list.push(gv)
  GVPS_BY_ULB.set(gv.ulb, list)
}

const rad = (x: number) => x * Math.PI / 180

/** metres between two points */
export function hav(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(a))
}

function inRing(x: number, y: number, ring: Ring): boolean {
  let s = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) s = !s
  }
  return s
}

export function inside(u: Ulb, lat: number, lng: number): boolean {
  const [a, b, c, d] = u.bb
  if (!(a <= lng && lng <= c && b <= lat && lat <= d)) return false
  return u.g.some(p => inRing(lng, lat, p[0]) && !p.slice(1).some(h => inRing(lng, lat, h)))
}

/** Metres from the point to the nearest boundary line. */
export function edgeDist(u: Ulb, lat: number, lng: number): number {
  const kx = 111320 * Math.cos(rad(lat)), ky = 110540
  let best = Infinity
  for (const p of u.g) for (const r of p) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - lng) * kx, ay = (r[i - 1][1] - lat) * ky
    const bx = (r[i][0] - lng) * kx, by = (r[i][1] - lat) * ky
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0
    best = Math.min(best, (ax + t * dx) ** 2 + (ay + t * dy) ** 2)
  }
  return Math.sqrt(best)
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6

/** A random point inside the ULB; `rand` returns [0, 1). */
export function randomPoint(u: Ulb, rand: () => number): [number, number] {
  const [a, b, c, d] = u.bb
  for (let i = 0; i < 20000; i++) {
    const lng = a + (c - a) * rand(), lat = b + (d - b) * rand()
    if (inside(u, lat, lng)) return [r6(lat), r6(lng)]
  }
  return [r6((b + d) / 2), r6((a + c) / 2)]
}
