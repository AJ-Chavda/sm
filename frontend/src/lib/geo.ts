import type { Ulb } from './types'

const rad = (d: number) => (d * Math.PI) / 180
export function hav(lat1: number, lng1: number, lat2: number, lng2: number) {
  const x = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(x))
}
export function bearing(lat1: number, lng1: number, lat2: number, lng2: number) {
  const y = Math.sin(rad(lng2 - lng1)) * Math.cos(rad(lat2))
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lng2 - lng1))
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
export const compass = (b: number) => DIRS[Math.round(b / 45) % 8]
export const fmtD = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`)
export const hhmm = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }) : '—')
export const fmtDur = (ms: number) => { const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` }
export const rs = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN')

function inRing(x: number, y: number, r: number[][]) {
  let s = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) s = !s
  }
  return s
}
export function inside(u: Ulb, lat: number, lng: number) {
  const b = u.bb
  if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) return false
  return u.g.some(p => inRing(lng, lat, p[0]) && !p.slice(1).some(h => inRing(lng, lat, h)))
}
export function edgeDist(u: Ulb, lat: number, lng: number) {
  const kx = 111320 * Math.cos(rad(lat)), ky = 110540
  let m = 1e18
  for (const p of u.g) for (const r of p) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - lng) * kx, ay = (r[i - 1][1] - lat) * ky, bx = (r[i][0] - lng) * kx, by = (r[i][1] - lat) * ky
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0
    m = Math.min(m, (ax + t * dx) ** 2 + (ay + t * dy) ** 2)
  }
  return Math.sqrt(m)
}
