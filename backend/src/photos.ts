/** Storing photos, with the facts the anti-false-data checks need (hash, pixel size, time taken). */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { MAX_PHOTO_MB, PHOTO_DIR } from './config.js'
import * as db from './db.js'
import { ULBS, edgeDist, inside } from './geo.js'
import { fail, round } from './http.js'
import type { User } from './auth.js'

export interface Jpeg { data: Buffer; sha: string; size: [number, number] | null }

const SOF = new Set([0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF])

/** [width, height] from the JPEG frame header, without decoding the picture. */
export function jpegSize(data: Buffer): [number, number] | null {
  let i = 2
  while (i + 9 < data.length) {
    if (data[i] !== 0xFF) { i++; continue }
    const m = data[i + 1]
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue }
    const seg = data.readUInt16BE(i + 2)
    if (SOF.has(m)) return [data.readUInt16BE(i + 7), data.readUInt16BE(i + 5)]
    i += 2 + seg
  }
  return null
}

/** Check an uploaded photo: JPEG, size limits. Returns the bytes, SHA-256 and pixel size. */
export function readJpeg(f: { buffer: Buffer } | undefined, o: { minPx?: number; what?: string } = {}): Jpeg {
  const what = o.what ?? 'Photo'
  if (!f) fail(422, `${what} is missing.`)
  const data = f!.buffer
  if (data.length > MAX_PHOTO_MB * 1024 * 1024) fail(413, `${what} is too large.`)
  if (data[0] !== 0xFF || data[1] !== 0xD8) fail(415, `${what} must be a JPEG taken in the app.`)
  const size = jpegSize(data)
  if (o.minPx && (!size || Math.min(...size) < o.minPx)) {
    fail(422, size ? `${what} is too small (${size[0]}×${size[1]} px). Take it with the app camera.` : `${what} is not a camera photo.`)
  }
  return { data, sha: crypto.createHash('sha256').update(data).digest('hex'), size }
}

export const newId = () => crypto.randomUUID().replace(/-/g, '')

/** Write the photo file and its row (call inside the request's transaction). */
export function store(u: User, day: string, p: Jpeg, lat: number, lng: number, acc: number, now: string, takenAt: string | null = null) {
  const id = newId()
  const rel = `${day}/${u.ulb_code}/${id}.jpg`
  const full = path.join(PHOTO_DIR, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, p.data)
  const x = ULBS.get(u.ulb_code!)!
  const ins = inside(x, lat, lng) ? 1 : 0
  const edge = round(edgeDist(x, lat, lng), 1)
  db.run('INSERT INTO photos(id,user_id,ulb_code,date,t,lat,lng,acc,inside,edge_m,path,bytes,sha256,taken_at,w,h) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, u.id, u.ulb_code, day, now, lat, lng, acc, ins, edge, rel, p.data.length, p.sha, takenAt, p.size?.[0] ?? null, p.size?.[1] ?? null)
  return { id, inside: ins, edge_m: edge }
}

export const seenBefore = (sha: string) => db.one('SELECT id, ulb_code, date FROM photos WHERE sha256=? LIMIT 1', sha)
