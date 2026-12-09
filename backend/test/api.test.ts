/** End-to-end API test on a throwaway database.  Run:  npm test   (from backend/) */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { AddressInfo } from 'node:net'
import jpegJs from 'jpeg-js'
import jwt from 'jsonwebtoken'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-test-'))
Object.assign(process.env, { DEV_LOGIN: '1', DB_PATH: path.join(TMP, 't.db'), PHOTO_DIR: path.join(TMP, 'p'), FRONTEND_DIR: path.join(TMP, 'none'),
  PORTAL_URL: '', CACHE_DIR: path.join(TMP, 'cache') })
// settings are read when the modules load, so they are imported after the environment is set
const { SSO_AUDIENCE, SSO_ISSUER, SSO_SECRET } = await import('../src/config.js')
const { GVPS_BY_ULB, ULBS, hav, inside } = await import('../src/geo.js')
const { createApp } = await import('../src/app.js')
const portal = await import('../src/portal.js')
const db = await import('../src/db.js')
const auth = await import('../src/auth.js')

const ULB = '802445'  // Bhuj
let BASE = ''
let server: import('node:http').Server
before(async () => {
  server = createApp().listen(0, '127.0.0.1')
  await new Promise(r => server.once('listening', r))
  BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => { server.close(); db.db().close() })

/** A real, unique JPEG each call (the server refuses a picture it has seen before). */
function jpeg(w = 800, h = 600): Buffer {
  const data = Buffer.alloc(w * h * 4)
  const [r, g, b] = crypto.randomBytes(3)
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255 }
  crypto.randomBytes(64).copy(data, 0)  // a few random pixels: never the same picture
  return jpegJs.encode({ data, width: w, height: h }, 80).data
}

function portalToken(over: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000)
  return jwt.sign({ iss: SSO_ISSUER, aud: SSO_AUDIENCE, sub: 'u1', name: 'Ramesh Patel', role: 'sm', ulb_code: ULB,
    iat: now, exp: now + 120, jti: crypto.randomUUID(), ...over }, SSO_SECRET, { algorithm: 'HS256' })
}

interface Res { status: number; body: any; buf: Buffer }
async function call(method: string, p: string, o: { tok?: string; json?: unknown; form?: Record<string, unknown>; files?: Record<string, Buffer> } = {}): Promise<Res> {
  const headers: Record<string, string> = o.tok ? { Authorization: `Bearer ${o.tok}` } : {}
  let body: BodyInit | undefined
  if (o.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(o.json) }
  if (o.form || o.files) {
    const fd = new FormData()
    for (const [k, v] of Object.entries(o.form ?? {})) fd.append(k, String(v))
    for (const [k, v] of Object.entries(o.files ?? {})) fd.append(k, new Blob([new Uint8Array(v)], { type: 'image/jpeg' }), `${k}.jpg`)
    body = fd
  }
  const r = await fetch(BASE + p, { method, headers, body })
  const buf = Buffer.from(await r.arrayBuffer())
  let parsed: unknown = null
  try { parsed = JSON.parse(buf.toString('utf8')) } catch { /* not JSON */ }
  return { status: r.status, body: parsed, buf }
}
const get = (p: string, tok?: string) => call('GET', p, { tok })
const post = (p: string, json: unknown, tok?: string) => call('POST', p, { json, tok })
const sso = async (over: Record<string, unknown> = {}) => (await post('/api/auth/sso', { token: portalToken(over) })).body.token as string

test('SSO rules', async () => {
  const t = portalToken()
  const r = await post('/api/auth/sso', { token: t })
  assert.equal(r.status, 200)
  assert.equal(r.body.user.ulb_name, 'Bhuj')
  assert.equal((await post('/api/auth/sso', { token: t })).status, 401, 'same link must not work twice')
  assert.equal((await post('/api/auth/sso', { token: portalToken({ exp: Math.floor(Date.now() / 1000) - 5 }) })).status, 401)
  assert.equal((await post('/api/auth/sso', { token: jwt.sign({ sub: 'x' }, 'wrong-secret') })).status, 401)
  assert.equal((await post('/api/auth/sso', { token: portalToken({ ulb_code: '000000' }) })).status, 403)
  assert.equal((await post('/api/auth/sso', { token: portalToken({ role: 'sfs' }) })).status, 403)
  assert.equal((await get('/api/me')).status, 401)
})

test('marshal day and dashboard', async () => {
  const sm = await sso({ sub: 'sm-bhuj' })
  const adm = await sso({ sub: 'st1', role: 'state_admin', ulb_code: null, name: 'State' })
  assert.equal((await get('/api/admin/day', sm)).status, 403, 'marshal cannot open the dashboard')
  assert.equal((await get('/api/sm/today', adm)).status, 403)

  const t = (await get('/api/sm/today', sm)).body
  const al = t.assignments as any[]
  const a = al.filter(x => x.kind !== 'toilet'), toilets = al.filter(x => x.kind === 'toilet')
  assert.equal(a.length, 5)
  assert.ok(a.every(x => x.kind === 'gvp_pending'))
  assert.equal(toilets.length, 2)
  assert.ok(toilets.every(x => x.info.address))
  const pending = new Set(GVPS_BY_ULB.get(ULB)!.filter(g => g.status === 'P').map(g => g.key))
  assert.ok(a.every(x => pending.has(x.ref_key)))
  assert.deepEqual((await get('/api/sm/today', sm)).body.assignments, al, 'same checks all day')

  const [g1, g2] = a
  const first = jpeg()
  const check = (x: any, form: Record<string, unknown>, photo = jpeg()) => call('POST', `/api/sm/assignments/${x.id}`, { tok: sm, form, files: { photo } })
  assert.equal((await check(g1, { status: 'garbage', lat: g1.lat, lng: g1.lng, acc: 5 })).status, 409, 'photo before starting duty is refused')

  assert.equal((await post('/api/sm/duty/start', { lat: g1.lat, lng: g1.lng, acc: 6 }, sm)).status, 200)
  const pts = [1, 2, 3, 4, 5].map(i => ({ lat: g1.lat + i * 0.0005, lng: g1.lng, acc: 5, t: `2026-12-07T10:0${i}:00+05:30` }))
  const tr = (await post('/api/sm/track', { points: pts }, sm)).body
  assert.equal(tr.stored, 5)
  assert.ok(tr.dist_m > 200 && tr.dist_m < 300)

  let r = await check(g1, { status: 'garbage', remark: 'heap near shop', lat: g1.lat + 0.0002, lng: g1.lng, acc: 6 }, first)
  assert.equal(r.body.verified, 1); assert.equal(r.body.status, 'garbage'); assert.ok(r.body.dist_m < 30)
  assert.equal((await check(g2, { status: 'cleaned', lat: g2.lat, lng: g2.lng, acc: 6 }, first)).status, 409, 'the same picture cannot be used twice')
  const t1 = toilets[0]
  assert.equal((await check(t1, { status: 'garbage', lat: t1.lat, lng: t1.lng, acc: 6 })).status, 422, 'toilet result is clean/dirty')
  r = await check(t1, { status: 'dirty', checks: '["Water available", "made up item"]', lat: t1.lat, lng: t1.lng, acc: 6 })
  assert.equal(r.body.status, 'dirty'); assert.equal(r.body.verified, 1); assert.deepEqual(r.body.checks, ['Water available'])
  const far = [g2.lat + 0.01, g2.lng]
  r = await check(g2, { status: 'cleaned', lat: far[0], lng: far[1], acc: 6 })
  assert.equal(r.body.verified, 0, 'photo far from the GVP is not verified')
  assert.ok(Math.abs(r.body.dist_m - hav(far[0], far[1], g2.lat, g2.lng)) < 1)

  r = await call('POST', '/api/sm/inspections', { tok: sm, files: { photo: jpeg() }, form: { objective: 'swm', status: 'bad', place: '',
    violations: '["Single-use plastic"]', plastic_kg: 2.5, remark: 'plastic bags', lat: g1.lat, lng: g1.lng, acc: 5 } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(r.body.violations, ['Single-use plastic'])
  await fineChecks(sm, adm, g1)
  assert.ok((await post('/api/sm/duty/stop', { lat: g1.lat, lng: g1.lng, acc: 5 }, sm)).body.stop_at)
  assert.equal((await post('/api/sm/track', { points: pts }, sm)).body.stored, 0, 'no track after stop')

  const day = (await get('/api/admin/day', adm)).body
  const k = day.kpis
  assert.deepEqual([k.marshals, k.completed, k.gvps_done, k.gvps_verified, k.gvps_required], [1, 1, 2, 1, 5])
  assert.deepEqual([k.toilets_required, k.toilets_done, k.toilets_dirty], [2, 1, 1])
  assert.deepEqual([k.fine, k.fines, k.violations, k.gvps_garbage], [100, 1, 1, 1])
  assert.equal(k.plastic_kg, 2.5, 'inspection kg; the seized-kg fine was rejected')
  const row = day.ulbs.find((x: any) => x.code === ULB)
  assert.equal(row.status, 'completed'); assert.equal(row.marshal.name, 'Ramesh Patel')
  assert.equal(day.ulbs.find((x: any) => x.code !== ULB).status, 'no_marshal')

  const det = (await get(`/api/admin/ulb/${ULB}`, adm)).body
  assert.deepEqual([det.track.length, det.assignments.length, det.inspections.length, det.fines.length], [6, 7, 1, 4])
  const pid = det.assignments[0].photo_id
  assert.ok((await get(`/api/photos/${pid}`, adm)).buf.equals(first))
  assert.equal((await get(`/api/photos/${pid}`, sm)).status, 200)

  const trend = (await get('/api/admin/trend?days=7', adm)).body
  assert.equal(trend.length, 7)
  assert.deepEqual([trend[6].gvps_verified, trend[6].toilets_verified, trend[6].fine], [1, 1, 100])
  const x = await get('/api/admin/export', adm)
  assert.equal(x.status, 200); assert.equal(x.buf.subarray(0, 2).toString(), 'PK')
  const hist = (await get('/api/sm/history', sm)).body
  assert.deepEqual([hist[0].gvps_done, hist[0].gvps_verified, hist[0].toilets_done, hist[0].fine], [2, 1, 1, 100])
  const pl = (await get(`/api/places/${ULB}`, sm)).body
  assert.ok(pl.toilets.items.length && pl.gvps.items.length); assert.equal(pl.gvps.source, 'file')
  assert.equal((await get('/api/places/802484', sm)).status, 404, 'a marshal sees only their own ULB')
  assert.equal((await get('/api/places/802484', adm)).status, 200)
})

/** Fines: everything that must be refused, then a good one, then flags and the state office review. */
async function fineChecks(sm: string, adm: string, g: any) {
  const now = new Date()
  assert.ok((await get('/api/sm/fine-rates', sm)).body.rates.length)
  const both = () => ({ evidence: jpeg(), receipt: jpeg() })
  const fine = (fields: Record<string, unknown> = {}, files: Record<string, Buffer> = both()) => call('POST', '/api/sm/fines', { tok: sm, files, form: {
    client_id: crypto.randomUUID(), offence_code: 'littering', amount: 100, offender_name: 'Mahesh Kirana', offender_mobile: '9876543210',
    payment_mode: 'cash', receipt_no: `R-${crypto.randomUUID().slice(0, 6)}`, lat: g.lat, lng: g.lng, acc: 6, taken_at: now.toISOString(),
    device_now: now.toISOString(), ...fields } })
  const review = (id: string, json: unknown) => post(`/api/admin/fines/${id}/review`, json, adm)
  const iso = (ms: number) => new Date(now.getTime() + ms).toISOString()

  assert.equal((await fine({ payment_mode: 'upi' })).status, 422, 'cash only')
  assert.equal((await fine({ receipt_no: '' })).status, 422, 'amount charged needs a receipt no.')
  assert.equal((await fine({}, { evidence: jpeg() })).status, 422, 'amount charged needs a receipt photo')
  assert.equal((await fine({ amount: 0, receipt_no: '' }, { evidence: jpeg() })).status, 422, '0 and nothing seized needs a remark')
  const big = await fine({ amount: 250000, receipt_no: 'R-BIG' })
  assert.equal(big.status, 200, 'no upper limit')
  await review(big.body.id, { action: 'reject', note: 'test record' })
  const sup = (await fine({ amount: 0, receipt_no: '', offence_code: 'plastic', plastic_kg: 12.5 }, { evidence: jpeg() })).body
  assert.deepEqual([sup.amount, sup.plastic_kg, sup.receipt_photo_id, sup.receipt_no], [0, 12.5, null, ''])
  await review(sup.id, { action: 'reject', note: 'test record' })
  assert.equal((await fine({ acc: 25 })).status, 422, 'weak GPS')
  assert.equal((await fine({ offender_mobile: '12345' })).status, 422)
  assert.equal((await fine({ taken_at: iso(3600_000) })).status, 422, 'future time')
  assert.equal((await fine({ taken_at: iso(-3 * 3600_000) })).status, 409, 'before duty started')
  assert.equal((await fine({}, { evidence: jpeg(200, 150), receipt: jpeg() })).status, 422, 'thumbnail / screenshot')
  const same = jpeg()
  assert.equal((await fine({}, { evidence: same, receipt: same })).status, 422, 'same picture twice')
  assert.equal((await fine({ offence_code: 'other', remark: 'x' })).status, 422, '"other" needs a description')

  const ev = jpeg()
  const good = await fine({ receipt_no: 'r-100', client_id: 'client-fine-0001' }, { evidence: ev, receipt: jpeg() })
  assert.equal(good.status, 200, JSON.stringify(good.body))
  const f = good.body
  assert.deepEqual([f.receipt_no, f.status, f.amount], ['R-100', 'pending', 100])
  assert.equal((await fine({ receipt_no: 'R-999', client_id: 'client-fine-0001' })).body.id, f.id, 'a retried upload returns the saved fine')
  assert.equal((await fine({ receipt_no: 'R-100' })).status, 409, 'receipt number used twice')
  assert.equal((await fine({}, { evidence: ev, receipt: jpeg() })).status, 409, 'photo reused')

  const far = (await fine({ lat: g.lat + 0.05, receipt_no: 'R-200', device_now: iso(30 * 60_000) })).body
  const codes = new Set(far.flags.map((x: any) => x.code))
  assert.ok(codes.has('off_route') && codes.has('clock'), JSON.stringify(far.flags))

  const lst = (await get('/api/admin/fines', adm)).body
  assert.equal(lst.summary.n, 4); assert.ok(lst.summary.flagged >= 1)
  assert.equal((await review(far.id, { action: 'reject', note: '' })).status, 422)
  let r = (await review(far.id, { action: 'reject', note: 'Photo not at the spot' })).body
  assert.equal(r.status, 'rejected'); assert.deepEqual(r.audit.map((x: any) => x.action), ['created', 'rejected'])
  r = (await review(f.id, { action: 'approve' })).body
  assert.equal(r.status, 'approved')
  assert.ok(r.earlier.some((e: any) => e.id === far.id), 'same offender found by mobile')
  assert.equal((await get('/api/admin/fines', adm)).body.summary.amount, 100, 'rejected fines are not counted')
  assert.equal((await get('/api/admin/fines-export', adm)).buf.subarray(0, 2).toString(), 'PK')
  assert.equal((await get('/api/admin/fines', sm)).status, 403)

  const rs = (await get('/api/admin/fine-rates', adm)).body as any[]
  const put = (list: any[]) => call('PUT', '/api/admin/fine-rates', { tok: adm, json: list.map(x => ({ ...x, active: Boolean(x.active) })) })
  assert.equal((await put(rs.filter(x => x.code !== 'spitting'))).body.length, rs.length - 1)
  assert.equal((await put(rs.filter(x => x.code !== 'littering'))).status, 409, 'an offence in use cannot be removed')
}

test('fallbacks: cleaned GVPs, then random points', async () => {
  // a ULB with no pending GVPs gets cleaned ones (to check for re-dumping)
  const code = [...ULBS.keys()].find(c => {
    const gs = GVPS_BY_ULB.get(c) ?? []
    return gs.length && !gs.some(g => g.status === 'P') && gs.filter(g => g.status === 'C').length >= 2
  })!
  const nc = Math.min(5, GVPS_BY_ULB.get(code)!.filter(g => g.status === 'C').length)
  let tok = await sso({ sub: 'sm-c', ulb_code: code })
  const kinds = ((await get('/api/sm/today', tok)).body.assignments as any[]).filter(x => x.kind !== 'toilet').map(x => x.kind)
  assert.deepEqual(kinds, [...Array(nc).fill('gvp_cleaned'), ...Array(5 - nc).fill('point')])
  // a ULB with no GVPs at all gets random points inside its boundary
  const code2 = [...ULBS.keys()].find(c => c !== code && c !== ULB)!
  const saved = GVPS_BY_ULB.get(code2)
  GVPS_BY_ULB.delete(code2)
  try {
    tok = await sso({ sub: 'sm-x', ulb_code: code2 })
    const a = ((await get('/api/sm/today', tok)).body.assignments as any[]).filter(x => x.kind !== 'toilet')
    assert.deepEqual(a.map(x => x.kind), Array(5).fill('point'))
    assert.ok(a.every(x => inside(ULBS.get(code2)!, x.lat, x.lng)))
  } finally {
    if (saved) GVPS_BY_ULB.set(code2, saved)
  }
})

test('dev login', async () => {
  const r = await post('/api/dev/login', { role: 'sm', ulb_code: ULB })
  assert.equal(r.status, 200); assert.equal(r.body.user.role, 'sm')
  assert.equal((await post('/api/dev/login', { role: 'sm', ulb_code: '000000' })).status, 422)
})

test('portal path: fetched over HTTP, then the saved copy when the portal is down', async () => {
  const keep = { ...portal.opts }
  Object.assign(portal.opts, {
    url: 'http://portal.test',
    http: async (p: string, params?: Record<string, string>) => {  // route the portal call into this app's /mock-portal
      const r = await fetch(`${BASE}/mock-portal${p}${params ? '?' + new URLSearchParams(params) : ''}`, { headers: { Authorization: 'Bearer dev-portal-key' } })
      if (!r.ok) throw new Error(await r.text())
      return r.json()
    },
  })
  try {
    portal.clearCache()
    let p = await portal.places('gvps', ULB)
    assert.equal(p.source, 'portal'); assert.equal(p.items.length, GVPS_BY_ULB.get(ULB)!.length)
    assert.equal((await portal.places('toilets', ULB)).source, 'file', 'toilets stay on the Excel file unless PORTAL_TOILETS=1')

    portal.opts.http = async () => { throw new Error('connection refused') }
    portal.clearCache()
    p = await portal.places('gvps', ULB)
    assert.equal(p.source, 'portal-cache'); assert.ok(p.error); assert.equal(p.items.length, GVPS_BY_ULB.get(ULB)!.length)
    portal.clearCache()
    assert.equal((await portal.places('gvps', '802484')).source, 'file', 'never fetched and portal down: the snapshot file')
  } finally {
    Object.assign(portal.opts, keep)
    portal.clearCache()
  }
})

test('migrates a v1 database', () => {
  const c = db.openDb(path.join(TMP, 'v1.db'))
  c.exec(`CREATE TABLE assignments (id INTEGER PRIMARY KEY, ulb_code TEXT NOT NULL, date TEXT NOT NULL, slot INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('gvp_pending','gvp_cleaned','point')), gvp_key TEXT, gvp_id TEXT, lat REAL NOT NULL, lng REAL NOT NULL,
    label TEXT NOT NULL, status TEXT CHECK (status IN ('cleaned','garbage')), remark TEXT, photo_id TEXT, done_at TEXT, done_by TEXT,
    dist_m REAL, verified INTEGER, UNIQUE (ulb_code, date, slot));
    CREATE TABLE photos (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ulb_code TEXT NOT NULL, date TEXT NOT NULL, t TEXT NOT NULL,
    lat REAL, lng REAL, acc REAL, inside INTEGER, edge_m REAL, path TEXT NOT NULL, bytes INTEGER);
    INSERT INTO assignments(ulb_code,date,slot,kind,gvp_key,gvp_id,lat,lng,label,status) VALUES ('802445','2026-12-01',1,'gvp_pending','802445:A','A',23.2,69.6,'GVP A','garbage');`)
  db.initDb(c)
  db.initDb(c)  // twice: must be a no-op the second time
  const r = c.prepare('SELECT * FROM assignments').get() as any
  assert.equal(r.ref_key, '802445:A'); assert.equal(r.status, 'garbage')
  c.exec("INSERT INTO assignments(ulb_code,date,slot,kind,lat,lng,label,status) VALUES ('802445','2026-12-01',2,'toilet',1,1,'T','dirty')")
  assert.ok((c.prepare('PRAGMA table_info(photos)').all() as any[]).some(x => x.name === 'sha256'))
  c.close()
})

test('session survives a missing user row (start duty was a 500 FOREIGN KEY error)', async () => {
  const tok = await sso({ sub: 'sm-gone', ulb_code: '802444' })
  db.run("DELETE FROM users WHERE id='sm-gone'")
  auth.known.delete('sm-gone')
  const r = await post('/api/sm/duty/start', { lat: 23.11, lng: 70.03, acc: 6 }, tok)
  assert.equal(r.status, 200, JSON.stringify(r.body))
})
