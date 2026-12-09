/** Address and map pieces for the photo stamp. Everything has an offline fallback. */

// ---------- Plus Code (Open Location Code), computed on the phone: no internet needed ----------
const OLC = '23456789CFGHJMPQRVWX'
export function plusCode(lat: number, lng: number, short = true) {
  // integer maths avoids float drift: 11-digit code = 1/8000° pairs, then a 4×5 grid step
  let la = Math.round((Math.min(89.9999999, Math.max(-90, lat)) + 90) * 8000 * 5 * 1000) // units of 1/(8000*5*1000)°
  let lo = Math.round((((lng + 180) % 360 + 360) % 360) * 8000 * 4 * 1000)
  const LA = 8000 * 5 * 1000, LO = 8000 * 4 * 1000
  let code = ''
  const steps = [20, 1, 1 / 20, 1 / 400, 1 / 8000]
  for (let i = 0; i < 5; i++) {
    const rl = steps[i] * LA, rg = steps[i] * LO
    const dl = Math.floor(la / rl), dg = Math.floor(lo / rg)
    la -= dl * rl; lo -= dg * rg
    code += OLC[dl] + OLC[dg]
    if (i === 3) code += '+'
  }
  const row = Math.floor(la / (LA / 8000 / 5)), col = Math.floor(lo / (LO / 8000 / 4))
  code += OLC[Math.min(4, row) * 4 + Math.min(3, col)]
  return short ? code.slice(4) : code
}

// ---------- reverse geocoding (OpenStreetMap), cached so a place seen once works offline ----------
export interface Place { line: string; locality: string; district: string; state: string; postcode: string }
const CACHE_KEY = 'geoCache'
const key = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}` // ~11 m
function readCache(): Record<string, Place> { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') } catch { return {} } }
let lastCall = 0

export function cachedPlace(lat: number, lng: number): Place | null {
  return readCache()[key(lat, lng)] ?? null
}

export async function reversePlace(lat: number, lng: number): Promise<Place | null> {
  const c = readCache(), k = key(lat, lng)
  if (c[k]) return c[k]
  if (!navigator.onLine || Date.now() - lastCall < 1100) return null // OSM asks for at most 1 request a second
  lastCall = Date.now()
  try {
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 6000)
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&zoom=18&addressdetails=1&accept-language=en`, { signal: ac.signal })
    clearTimeout(tm)
    const a = (await r.json()).address || {}
    const locality = a.town || a.city || a.village || a.suburb || a.hamlet || a.county || ''
    const parts = [a.road || a.neighbourhood || a.residential || a.amenity, a.suburb !== locality ? a.suburb : '', locality, [a.state, a.postcode].filter(Boolean).join(' '), a.country || 'India']
    const place: Place = { line: [...new Set(parts.filter(Boolean))].join(', '), locality, district: a.state_district || '', state: a.state || 'Gujarat', postcode: a.postcode || '' }
    const keys = Object.keys(c)
    if (keys.length > 400) keys.slice(0, 100).forEach(x => delete c[x])
    c[k] = place
    localStorage.setItem(CACHE_KEY, JSON.stringify(c))
    return place
  } catch { return null }
}

// ---------- satellite tiles for the mini map (cached by the service worker / HTTP cache) ----------
export const MINI_Z = 17
const tileXY = (lat: number, lng: number, z: number) => {
  const n = 2 ** z, r = (lat * Math.PI) / 180
  return [((lng + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n]
}
const tileUrl = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
const tileMem = new Map<string, ImageBitmap | null>()

async function getTile(z: number, x: number, y: number) {
  const k = `${z}/${x}/${y}`
  if (tileMem.has(k)) return tileMem.get(k)!
  try {
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 5000)
    const r = await fetch(tileUrl(z, x, y), { mode: 'cors', signal: ac.signal })
    clearTimeout(tm)
    if (!r.ok) throw 0
    const bmp = await createImageBitmap(await r.blob())
    tileMem.set(k, bmp)
    return bmp
  } catch { return null }
}

/**
 * 3×3 satellite tiles around a point, as a ready-to-draw picture plus where the point falls in it.
 * Returns null when tiles cannot be loaded (offline and never seen), so the caller draws the boundary-only map.
 */
export async function satelliteAround(lat: number, lng: number, z = MINI_Z) {
  const [fx, fy] = tileXY(lat, lng, z)
  const tx = Math.floor(fx), ty = Math.floor(fy)
  const tiles = await Promise.all([-1, 0, 1].flatMap(dy => [-1, 0, 1].map(async dx => ({ dx, dy, bmp: await getTile(z, tx + dx, ty + dy) }))))
  if (tiles.filter(t => t.bmp).length < 5) return null
  return { tiles, px: (fx - tx + 1) * 256, py: (fy - ty + 1) * 256, z, tx, ty }
}
export const lngLatToMini = (lat: number, lng: number, m: { z: number; tx: number; ty: number }) => {
  const [fx, fy] = tileXY(lat, lng, m.z)
  return [(fx - m.tx + 1) * 256, (fy - m.ty + 1) * 256]
}
