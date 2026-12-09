import type { Ulb } from './types'
import { lngLatToMini, type satelliteAround } from './place'

export const STAMP_BADGE = 'Swachhta Marshal'

export interface StampInfo {
  title: string            // "Waghodia, Gujarat, India"
  address: string          // "894W+H53, Station Road, Waghodia, Gujarat 391760, India"
  lat: number
  lng: number
  acc: number
  t: Date
  visitUlb: Ulb            // the ULB being inspected (for inside / outside)
  inside: boolean
  edge: number
  near: string
  tag: string
  remark: string
  track?: [number, number, ...number[]][]
  sat?: Awaited<ReturnType<typeof satelliteAround>>
}

const MAX_SIDE = 4000 // keep the camera's detail; the stamp scales with the photo
const pad2 = (n: number) => String(n).padStart(2, '0')

/** "Thursday, 05/11/2026 06:15 PM GMT +05:30", the same style as GPS camera apps. */
export function stampTime(t: Date) {
  const day = t.toLocaleDateString('en-IN', { weekday: 'long' })
  const h = t.getHours(), h12 = h % 12 || 12
  const o = -t.getTimezoneOffset(), sg = o >= 0 ? '+' : '-', a = Math.abs(o)
  return `${day}, ${pad2(t.getDate())}/${pad2(t.getMonth() + 1)}/${t.getFullYear()} ${pad2(h12)}:${pad2(t.getMinutes())}:${pad2(t.getSeconds())} ${h < 12 ? 'AM' : 'PM'} GMT ${sg}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`
}
const fmtM = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`)

/**
 * Burns a compact GPS box into the bottom-left corner of the photo: mini map on the left, details on the right,
 * badge on top. Works offline (falls back to a boundary-only mini map), then adds EXIF GPS + time.
 */
export async function stampPhoto(src: CanvasImageSource, sw: number, sh: number, info: StampInfo): Promise<{ blob: Blob; w: number; h: number }> {
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh))
  const W = Math.round(sw * k), H = Math.round(sh * k)
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')!
  g.drawImage(src, 0, 0, W, H)

  const u = Math.min(W, H) / 1000
  const margin = 22 * u, pad = 16 * u, gap = 16 * u
  const F = (px: number, bold = false) => `${bold ? 600 : 400} ${Math.round(px * u)}px Roboto, "Segoe UI", system-ui, -apple-system, sans-serif`
  const maxText = Math.min(W * 0.62, W - 2 * margin - 300 * u)

  type Line = { text: string; f: string; color: string; pill?: string; h: number; flag?: boolean }
  const lines: Line[] = []
  const push = (text: string, px: number, bold = false, color = '#fff', pill?: string, maxLines = 2) => {
    g.font = F(px, bold)
    for (const t of wrap(g, text, maxText, maxLines)) lines.push({ text: t, f: F(px, bold), color, pill, h: px * 1.3 * u })
  }
  push(info.title, 38, true, '#fff', undefined, 1)
  lines[0].flag = true
  push(info.address, 25)
  push(`Lat ${info.lat.toFixed(6)}°  Long ${info.lng.toFixed(6)}°  ±${Math.round(info.acc)} m`, 25)
  push(stampTime(info.t), 25)
  if (info.inside) push(`✓ Inside ${info.visitUlb.n} limit · ${fmtM(info.edge)} from boundary`, 24, true, '#8dffbe')
  else push(`✕ OUTSIDE ${info.visitUlb.n} LIMIT · ${fmtM(info.edge)}`, 24, true, '#fff', '#d93025')
  if (info.tag) push(`Tag : ${info.tag}`, 25, true, '#ffe08a')
  if (info.remark) push(`Note : ${info.remark}`, 25, false, '#fff', undefined, 3)
  if (info.near) push(`Near : ${info.near}`, 23, false, '#d7dde3', undefined, 1)

  let textW = 0
  for (const l of lines) { g.font = l.f; textW = Math.max(textW, g.measureText(l.text).width + (l.pill ? 16 * u : 0) + (l.flag ? 56 * u : 0)) }
  const textH = lines.reduce((a, l) => a + l.h, 0)
  const boxH = Math.max(textH + pad * 2, 230 * u)
  const mapS = boxH
  const boxW = Math.min(W - 2 * margin, mapS + gap + textW + pad)
  const x0 = margin, y0 = H - margin - boxH

  // badge above the box, right-aligned, like GPS camera apps
  g.font = F(20, true)
  const bw = g.measureText(STAMP_BADGE).width + 52 * u, bh = 34 * u
  g.fillStyle = 'rgba(20,24,28,0.82)'
  roundRect(g, x0 + boxW - bw, y0 - bh - 6 * u, bw, bh, 6 * u); g.fill()
  badgeIcon(g, x0 + boxW - bw + 9 * u, y0 - bh - 6 * u + 6 * u, 22 * u)
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'left'
  g.fillText(STAMP_BADGE, x0 + boxW - bw + 40 * u, y0 - bh / 2 - 6 * u)

  // box
  g.fillStyle = 'rgba(20,24,28,0.62)'
  roundRect(g, x0, y0, boxW, boxH, 10 * u); g.fill()
  g.save()
  roundRect(g, x0, y0, mapS, boxH, 10 * u); g.clip()
  miniMap(g, x0, y0, mapS, info, u)
  g.restore()

  let y = y0 + (boxH - textH) / 2
  const tx = x0 + mapS + gap
  g.textBaseline = 'top'
  for (const l of lines) {
    g.font = l.f
    if (l.pill) { const w = g.measureText(l.text).width; g.fillStyle = l.pill; roundRect(g, tx - 6 * u, y - 2 * u, w + 12 * u, l.h, 6 * u); g.fill() }
    g.fillStyle = l.color
    g.fillText(l.text, tx, y + 1 * u)
    if (l.flag) flag(g, tx + g.measureText(l.text).width + 14 * u, y + l.h * 0.18, 40 * u)
    y += l.h
  }

  const jpeg = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/jpeg', 0.92))
  const blob = new Blob([withExif(await jpeg.arrayBuffer(), info.lat, info.lng, info.t)], { type: 'image/jpeg' })
  return { blob, w: W, h: H }
}

function wrap(g: CanvasRenderingContext2D, text: string, max: number, maxLines: number) {
  const words = text.split(/\s+/), out: string[] = []
  let cur = '', i = 0
  for (; i < words.length; i++) {
    const t = cur ? cur + ' ' + words[i] : words[i]
    if (g.measureText(t).width > max && cur) { out.push(cur); cur = words[i]; if (out.length === maxLines) break } else cur = t
  }
  if (out.length < maxLines && cur) out.push(cur)
  else if (i < words.length) out[maxLines - 1] = out[maxLines - 1].replace(/\s*\S{0,3}$/, '…')
  return out
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath()
}

/** Indian flag drawn with shapes (emoji flags do not render on every phone). */
function flag(g: CanvasRenderingContext2D, x: number, y: number, w: number) {
  const h = w * 2 / 3, s = h / 3
  g.save()
  roundRect(g, x, y, w, h, w * 0.06); g.clip()
  g.fillStyle = '#FF9933'; g.fillRect(x, y, w, s)
  g.fillStyle = '#FFFFFF'; g.fillRect(x, y + s, w, s)
  g.fillStyle = '#138808'; g.fillRect(x, y + 2 * s, w, s)
  g.strokeStyle = '#000080'; g.lineWidth = Math.max(1, s * 0.09)
  g.beginPath(); g.arc(x + w / 2, y + h / 2, s * 0.42, 0, Math.PI * 2); g.stroke()
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI; g.beginPath(); g.moveTo(x + w / 2 - Math.cos(a) * s * 0.42, y + h / 2 - Math.sin(a) * s * 0.42); g.lineTo(x + w / 2 + Math.cos(a) * s * 0.42, y + h / 2 + Math.sin(a) * s * 0.42); g.stroke() }
  g.restore()
}

function badgeIcon(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.fillStyle = '#1b4fd6'; roundRect(g, x, y, s, s, s * 0.25); g.fill()
  g.fillStyle = '#fff'; g.beginPath()
  g.arc(x + s / 2, y + s * 0.42, s * 0.24, Math.PI, 0); g.lineTo(x + s / 2, y + s * 0.88); g.closePath(); g.fill()
  g.fillStyle = '#1b4fd6'; g.beginPath(); g.arc(x + s / 2, y + s * 0.42, s * 0.1, 0, Math.PI * 2); g.fill()
}

/** Map-style red pin with its tip at (x, y). */
function pin(g: CanvasRenderingContext2D, x: number, y: number, s: number, color = '#ea4335') {
  g.save()
  g.fillStyle = 'rgba(0,0,0,0.3)'; g.beginPath(); g.ellipse(x, y, s * 0.28, s * 0.1, 0, 0, Math.PI * 2); g.fill()
  g.fillStyle = color; g.strokeStyle = '#a50e0e'; g.lineWidth = s * 0.05
  g.beginPath(); g.arc(x, y - s * 0.72, s * 0.34, Math.PI * 0.82, Math.PI * 2.18); g.lineTo(x, y); g.closePath(); g.fill(); g.stroke()
  g.fillStyle = '#7d1010'; g.beginPath(); g.arc(x, y - s * 0.72, s * 0.12, 0, Math.PI * 2); g.fill()
  g.restore()
}

/** Satellite mini map with the ULB boundary and a pin; boundary-only drawing when tiles are not available offline. */
function miniMap(g: CanvasRenderingContext2D, x: number, y: number, s: number, info: StampInfo, u: number) {
  const m = info.sat
  if (m) {
    const crop = 300 // tile pixels shown (~350 m at zoom 17)
    const k = s / crop, ox = m.px - crop / 2, oy = m.py - crop / 2
    g.fillStyle = '#556'; g.fillRect(x, y, s, s)
    for (const t of m.tiles) if (t.bmp) g.drawImage(t.bmp, x + ((t.dx + 1) * 256 - ox) * k, y + ((t.dy + 1) * 256 - oy) * k, 256 * k, 256 * k)
    g.beginPath()
    for (const poly of info.visitUlb.g) for (const ring of poly) ring.forEach(([lng, lat], i) => {
      const [px, py] = lngLatToMini(lat, lng, m)
      const X = x + (px - ox) * k, Y = y + (py - oy) * k
      i ? g.lineTo(X, Y) : g.moveTo(X, Y)
    })
    g.strokeStyle = '#ffd400'; g.lineWidth = 3 * u; g.stroke()
    pin(g, x + s / 2, y + s / 2, 56 * u)
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = `500 ${Math.round(13 * u)}px sans-serif`; g.textBaseline = 'bottom'; g.textAlign = 'left'
    g.fillText('© Esri', x + 6 * u, y + s - 4 * u)
    return
  }
  // offline: draw the ULB outline around the point from local data
  g.fillStyle = '#eef0e6'; g.fillRect(x, y, s, s)
  let [a, b, c, d] = info.visitUlb.bb
  const far = info.lng < a - (c - a) * 2 || info.lng > c + (c - a) * 2 || info.lat < b - (d - b) * 2 || info.lat > d + (d - b) * 2
  if (far) { const r = 0.01; a = info.lng - r; c = info.lng + r; b = info.lat - r; d = info.lat + r } // far outside: centre on the point
  else { a = Math.min(a, info.lng); b = Math.min(b, info.lat); c = Math.max(c, info.lng); d = Math.max(d, info.lat) }
  const kx = Math.cos((((b + d) / 2) * Math.PI) / 180)
  const span = Math.max((c - a) * kx, d - b) * 1.2 || 0.01
  const cx = (a + c) / 2, cy = (b + d) / 2
  const P = (lng: number, lat: number): [number, number] => [x + s / 2 + (((lng - cx) * kx) / span) * s, y + s / 2 - ((lat - cy) / span) * s]
  g.beginPath()
  for (const poly of info.visitUlb.g) for (const ring of poly) ring.forEach(([lng, lat], i) => { const [px, py] = P(lng, lat); i ? g.lineTo(px, py) : g.moveTo(px, py) })
  g.fillStyle = 'rgba(27,79,214,0.15)'; g.fill('evenodd')
  g.strokeStyle = '#1b4fd6'; g.lineWidth = 3 * u; g.stroke()
  if (info.track && info.track.length > 1 && !far) {
    g.beginPath()
    info.track.forEach(([lat, lng], i) => { const [px, py] = P(lng, lat); i ? g.lineTo(px, py) : g.moveTo(px, py) })
    g.strokeStyle = '#ff7a00'; g.lineWidth = 2.5 * u; g.stroke()
  }
  const [px, py] = P(info.lng, info.lat)
  pin(g, px, py + 20 * u, 48 * u)
  g.fillStyle = '#15191e'; g.font = `700 ${Math.round(18 * u)}px sans-serif`; g.textAlign = 'right'; g.textBaseline = 'top'
  g.fillText('N ↑', x + s - 8 * u, y + 8 * u)
  g.textAlign = 'left'
}

// ---------- EXIF: GPS + date/time, inserted after the JFIF header ----------
function withExif(jpeg: ArrayBuffer, lat: number, lng: number, t: Date): Uint8Array<ArrayBuffer> {
  const dt = `${t.getFullYear()}:${pad2(t.getMonth() + 1)}:${pad2(t.getDate())} ${pad2(t.getHours())}:${pad2(t.getMinutes())}:${pad2(t.getSeconds())}\0`
  const T = new DataView(new ArrayBuffer(222))
  let o = 0
  const u16 = (v: number) => { T.setUint16(o, v); o += 2 }, u32 = (v: number) => { T.setUint32(o, v); o += 4 }
  const entry = (tag: number, type: number, count: number, value: number | number[]) => {
    u16(tag); u16(type); u32(count)
    if (Array.isArray(value)) { value.forEach((b, i) => T.setUint8(o + i, b)); o += 4 } else if (type === 3) { u16(value); u16(0) } else u32(value)
  }
  const ascii = (s: string) => { for (let i = 0; i < s.length; i++) T.setUint8(o++, s.charCodeAt(i)) }
  const rat = (v: number) => { const deg = Math.floor(v), mf = (v - deg) * 60, min = Math.floor(mf), sec = Math.round((mf - min) * 60 * 10000); u32(deg); u32(1); u32(min); u32(1); u32(sec); u32(10000) }
  u16(0x4d4d); u16(42); u32(8)                                     // TIFF header, big-endian
  u16(3); entry(0x0132, 2, 20, 50); entry(0x8769, 4, 1, 70); entry(0x8825, 4, 1, 108); u32(0)   // IFD0
  ascii(dt)                                                         // 50
  u16(1); entry(0x9003, 2, 20, 88); u32(0)                          // Exif IFD at 70
  ascii(dt)                                                         // 88
  u16(5)                                                            // GPS IFD at 108
  entry(0x0000, 1, 4, [2, 3, 0, 0])
  entry(0x0001, 2, 2, [lat >= 0 ? 78 : 83, 0, 0, 0])
  entry(0x0002, 5, 3, 174)
  entry(0x0003, 2, 2, [lng >= 0 ? 69 : 87, 0, 0, 0])
  entry(0x0004, 5, 3, 198)
  u32(0)
  rat(Math.abs(lat)); rat(Math.abs(lng))                            // 174, 198 → 222
  const tiff = new Uint8Array(T.buffer)
  const app1 = new Uint8Array(4 + 6 + tiff.length)
  app1.set([0xff, 0xe1, ((app1.length - 2) >> 8) & 0xff, (app1.length - 2) & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0])
  app1.set(tiff, 10)
  const src = new Uint8Array(jpeg)
  let at = 2 // after SOI; skip a JFIF APP0 if present
  if (src[2] === 0xff && src[3] === 0xe0) at = 4 + ((src[4] << 8) | src[5])
  const out = new Uint8Array(new ArrayBuffer(src.length + app1.length))
  out.set(src.subarray(0, at)); out.set(app1, at); out.set(src.subarray(at), at + app1.length)
  return out
}
