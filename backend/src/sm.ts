/** Marshal's phone app: today's duty, the random GVP / toilet checks, other inspections and history. Fines: fines.ts. */
import { Router } from 'express'
import * as assign from './assign.js'
import type { User } from './auth.js'
import { marshal } from './auth.js'
import { GVP_RADIUS_M, GVPS_PER_DAY, NEED_ACC_M, TOILETS_PER_DAY, nowIso, todayIst } from './config.js'
import * as db from './db.js'
import { ULBS, hav, inside } from './geo.js'
import { fail, file, num, round, str, upload } from './http.js'
import * as photos from './photos.js'
import * as portal from './portal.js'

export const router = Router()
router.use(marshal)

export const OBJECTIVES = new Set(['gvp', 'd2d', 'vc', 'legacy', 'swm'])  // swm = Bulk waste generator (BWG)
export const TOILET_CHECKS = ['Clean floor and pan', 'Water available', 'Lights working', 'Doors and latches work', 'Caretaker present',
  'Separate section for women', 'Not smelling']

export const duty = (uid: string, day: string) => db.one('SELECT * FROM duties WHERE user_id=? AND date=?', uid, day)

function needDuty(u: User, day: string) {
  const d = duty(u.id, day)
  if (!d) fail(409, 'Start duty first.')
  if (d!.stop_at) fail(409, 'Duty already stopped for today.')
  return d!
}

/** Check and store a photo from a GVP / toilet check or an inspection (the same picture twice is refused). */
function savePhoto(u: User, day: string, f: Express.Multer.File | undefined, lat: number, lng: number, acc: number, takenAt = '') {
  const p = photos.readJpeg(f)
  if (photos.seenBefore(p.sha)) fail(409, 'This photo was already uploaded before. Take a new photo.')
  return photos.store(u, day, p, lat, lng, acc, nowIso(), takenAt || null)
}

const fix = (b: Record<string, unknown>) => ({
  lat: num(b, 'lat', { required: true, min: -90, max: 90 }),
  lng: num(b, 'lng', { required: true, min: -180, max: 180 }),
  acc: b?.acc === undefined || b?.acc === null || b?.acc === '' ? null : num(b, 'acc'),
})
const insideUlb = (u: User, lat: number, lng: number) => inside(ULBS.get(u.ulb_code!)!, lat, lng) ? 1 : 0
const parseList = (s: string): unknown[] => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : [] } catch { return [] } }

router.get('/today', async (req, res) => {
  const u = req.user!, day = todayIst()
  const a = await assign.forDay(u.ulb_code!, day)
  const d = duty(u.id, day)
  const ins = db.rows('SELECT * FROM inspections WHERE user_id=? AND date=? ORDER BY t', u.id, day)
  for (const i of ins) i.violations = JSON.parse(i.violations || '[]')
  const x = ULBS.get(u.ulb_code!)!
  const name = (await portal.ulbMaster()).get(x.c)?.name || x.n
  const g = await portal.places('gvps', u.ulb_code!)
  res.json({
    date: day, ulb: { code: x.c, name, district: x.d, zone: x.z }, duty: d ?? null, assignments: a, inspections: ins,
    gvp_data_as_of: g.as_of ?? '', gvp_source: g.source,
    rules: { gvps_per_day: GVPS_PER_DAY, toilets_per_day: TOILETS_PER_DAY, gvp_radius_m: GVP_RADIUS_M, need_acc_m: NEED_ACC_M, toilet_checks: TOILET_CHECKS },
  })
})

router.post('/duty/start', (req, res) => {
  const u = req.user!, day = todayIst(), f = fix(req.body)
  res.json(db.tx(() => {
    const d = duty(u.id, day)
    if (d) return d
    const t = nowIso()
    const id = db.run('INSERT INTO duties(user_id,ulb_code,date,start_at,start_lat,start_lng,start_acc,start_inside) VALUES (?,?,?,?,?,?,?,?)',
      u.id, u.ulb_code, day, t, f.lat, f.lng, f.acc, insideUlb(u, f.lat, f.lng)).lastInsertRowid
    db.run('INSERT INTO track(duty_id,t,lat,lng,acc) VALUES (?,?,?,?,?)', id, t, f.lat, f.lng, f.acc)
    return duty(u.id, day)
  }))
})

router.post('/duty/stop', (req, res) => {
  const u = req.user!, day = todayIst(), f = fix(req.body)
  res.json(db.tx(() => {
    const d = duty(u.id, day)
    if (!d) fail(409, 'Duty was not started today.')
    if (d!.stop_at) return d
    db.run('UPDATE duties SET stop_at=?, stop_lat=?, stop_lng=?, stop_acc=?, stop_inside=? WHERE id=?',
      nowIso(), f.lat, f.lng, f.acc, insideUlb(u, f.lat, f.lng), d!.id)
    return duty(u.id, day)
  }))
})

/** GPS points recorded during duty: [{lat, lng, acc, t}] (t = ISO time on the phone). Jitter and jumps are dropped. */
router.post('/track', (req, res) => {
  const u = req.user!, day = todayIst()
  const pts = req.body?.points
  if (!Array.isArray(pts)) fail(422, '"points" must be a list.')
  res.json(db.tx(() => {
    const d = duty(u.id, day)
    if (!d || d.stop_at) return { stored: 0 }
    let last = db.one<{ lat: number; lng: number }>('SELECT lat,lng FROM track WHERE duty_id=? ORDER BY t DESC LIMIT 1', d.id)
    let dist = 0, stored = 0
    for (const p of pts.slice(0, 2000)) {
      const lat = Number(p?.lat), lng = Number(p?.lng), acc = Number(p?.acc || 0), t = String(p?.t || nowIso())
      if (![lat, lng, acc].every(Number.isFinite) || acc > 60) continue
      if (last) {
        const step = hav(last.lat, last.lng, lat, lng)
        if (step < 8 || step > 2000) continue  // GPS jitter, or an impossible jump
        dist += step
      }
      db.run('INSERT INTO track(duty_id,t,lat,lng,acc) VALUES (?,?,?,?,?)', d.id, t, lat, lng, acc)
      stored++
      last = { lat, lng }
    }
    db.run('UPDATE duties SET dist_m = dist_m + ? WHERE id=?', dist, d.id)
    return { stored, dist_m: d.dist_m + dist }
  }))
})

/** Photo and result for one of today's GVPs / toilets. */
router.post('/assignments/:aid', upload, (req, res) => {
  const u = req.user!, day = todayIst(), b = req.body ?? {}
  const aid = num(req.params, 'aid', { int: true })
  const status = str(b, 'status', { required: true }), remark = str(b, 'remark'), checks = str(b, 'checks', { def: '[]' }), takenAt = str(b, 'taken_at')
  const lat = num(b, 'lat', { required: true }), lng = num(b, 'lng', { required: true }), acc = num(b, 'acc', { required: true })
  if (!file(req, 'photo')) fail(422, 'Photo is missing.')
  const r = db.tx(() => {
    needDuty(u, day)
    const a = db.one('SELECT * FROM assignments WHERE id=? AND ulb_code=? AND date=?', aid, u.ulb_code, day)
    if (!a) fail(404, "Not one of today's checks.")
    const allowed = a!.kind === 'toilet' ? ['clean', 'dirty'] : ['cleaned', 'garbage']
    if (!allowed.includes(status)) fail(422, `status must be ${allowed.join(' or ')}`)
    const ok = a!.kind === 'toilet' ? parseList(checks).filter(x => TOILET_CHECKS.includes(x as string)) : []
    const p = savePhoto(u, day, file(req, 'photo'), lat, lng, acc, takenAt)
    const dist = hav(lat, lng, a!.lat, a!.lng)
    db.run('UPDATE assignments SET status=?, checks=?, remark=?, photo_id=?, done_at=?, done_by=?, dist_m=?, verified=? WHERE id=?',
      status, JSON.stringify(ok), remark.trim().slice(0, 500), p.id, nowIso(), u.id, round(dist, 1), dist <= GVP_RADIUS_M && acc <= NEED_ACC_M ? 1 : 0, aid)
    return db.one('SELECT * FROM assignments WHERE id=?', aid)!
  })
  res.json(assign.parseAssignment(r))
})

/** Another inspection (objective, status, violations, plastic seized), photo optional. */
router.post('/inspections', upload, (req, res) => {
  const u = req.user!, day = todayIst(), b = req.body ?? {}
  const objective = str(b, 'objective', { required: true }), status = str(b, 'status', { required: true })
  if (!OBJECTIVES.has(objective) || !['ok', 'mixed', 'bad'].includes(status)) fail(422, 'Unknown objective or status.')
  const viol = parseList(str(b, 'violations', { def: '[]' })).map(v => String(v).slice(0, 80)).slice(0, 10)
  const fine = num(b, 'fine', { def: 0 }), kg = num(b, 'plastic_kg', { def: 0 })
  const lat = num(b, 'lat', { required: true }), lng = num(b, 'lng', { required: true }), acc = num(b, 'acc', { required: true })
  const r = db.tx(() => {
    needDuty(u, day)
    const pid = file(req, 'photo') ? savePhoto(u, day, file(req, 'photo'), lat, lng, acc).id : null
    const id = photos.newId()
    db.run(`INSERT INTO inspections(id,user_id,ulb_code,date,t,lat,lng,acc,inside,objective,place,status,violations,fine,receipt,plastic_kg,remark,photo_id)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, u.id, u.ulb_code, day, nowIso(), lat, lng, acc, insideUlb(u, lat, lng), objective, str(b, 'place').slice(0, 80), status,
      JSON.stringify(viol), Math.max(0, fine), str(b, 'receipt').slice(0, 40), Math.max(0, kg), str(b, 'remark').trim().slice(0, 500), pid)
    return db.one('SELECT * FROM inspections WHERE id=?', id)!
  })
  res.json({ ...r, violations: viol })
})

/** Last 30 days */
router.get('/history', (req, res) => {
  const u = req.user!
  res.json(db.rows('SELECT * FROM duties WHERE user_id=? ORDER BY date DESC LIMIT 30', u.id).map(d => {
    const a = db.rows('SELECT kind, status, verified FROM assignments WHERE ulb_code=? AND date=?', u.ulb_code, d.date)
    const g = a.filter(x => x.kind !== 'toilet'), t = a.filter(x => x.kind === 'toilet')
    const n = db.one('SELECT COUNT(*) n FROM inspections WHERE user_id=? AND date=?', u.id, d.date)!
    const f = db.one("SELECT COUNT(*) n, COALESCE(SUM(amount),0) amt FROM fines WHERE user_id=? AND date=? AND status!='rejected'", u.id, d.date)!
    return { ...d, gvps_done: g.filter(x => x.status).length, gvps_verified: g.filter(x => x.verified).length, gvps_total: g.length,
      toilets_done: t.filter(x => x.status).length, toilets_verified: t.filter(x => x.verified).length, toilets_total: t.length,
      inspections: n.n, fines: f.n, fine: f.amt }
  }))
})
