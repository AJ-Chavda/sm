/** State office dashboard API (role: state_admin). */
import { Router } from 'express'
import ExcelJS from 'exceljs'
import { stateAdmin } from './auth.js'
import { GVPS_PER_DAY, TOILETS_PER_DAY, addDays, isDay, parseTime, todayIst } from './config.js'
import * as db from './db.js'
import { fillSheet, finishSheet, query as fineQuery, sendXlsx } from './fines.js'
import { ULBS } from './geo.js'
import { fail, num, round, str } from './http.js'

export const router = Router()
router.use(stateAdmin)

function dayParam(q: Record<string, unknown>): string {
  const d = str(q, 'date')
  if (!d) return todayIst()
  if (!isDay(d)) fail(422, 'date must be YYYY-MM-DD')
  return d
}

const hours = (a: string | null, b: string | null) => a ? round(((b ? parseTime(b) : Date.now()) - parseTime(a)) / 3600_000) : null

type Ins = { n: number; viol: number; fine: number; plastic_kg: number }
type Fn = { n: number; amount: number; pending: number; flagged: number; kg: number }
const CELL = ['id', 'slot', 'kind', 'label', 'ref_id', 'lat', 'lng', 'status', 'verified', 'dist_m', 'photo_id', 'done_at', 'remark']

/** One row per ULB for the day: marshal, duty, the random checks, inspection and fine totals. */
export function dayRows(day: string) {
  const sms = new Map<string, db.Row>()
  for (const u of db.rows("SELECT * FROM users WHERE role='sm' ORDER BY last_login DESC")) if (!sms.has(u.ulb_code)) sms.set(u.ulb_code, u)
  const duties = new Map(db.rows('SELECT * FROM duties WHERE date=?', day).map(d => [d.ulb_code as string, d]))
  const asg = new Map<string, db.Row[]>()
  for (const a of db.rows('SELECT * FROM assignments WHERE date=? ORDER BY slot', day)) asg.set(a.ulb_code, [...(asg.get(a.ulb_code) ?? []), a])
  const ins = new Map<string, Ins>()
  const insOf = (code: string) => { let s = ins.get(code); if (!s) ins.set(code, s = { n: 0, viol: 0, fine: 0, plastic_kg: 0 }); return s }
  for (const i of db.rows('SELECT * FROM inspections WHERE date=?', day)) {
    const s = insOf(i.ulb_code)
    s.n++; s.viol += i.status !== 'ok' ? 1 : 0; s.plastic_kg += i.plastic_kg || 0
  }
  const fn = new Map<string, Fn>()
  for (const f of db.rows('SELECT ulb_code, amount, plastic_kg, status, flags FROM fines WHERE date=?', day)) {
    let s = fn.get(f.ulb_code)
    if (!s) fn.set(f.ulb_code, s = { n: 0, amount: 0, pending: 0, flagged: 0, kg: 0 })
    if (f.status === 'rejected') continue
    s.n++; s.amount += f.amount; s.kg += f.plastic_kg || 0
    s.pending += f.status === 'pending' ? 1 : 0
    s.flagged += f.status === 'pending' && f.flags !== '[]' ? 1 : 0
  }
  for (const [code, s] of fn) {  // inspections.fine kept for older clients; the amount now comes from the fines table
    const x = insOf(code)
    x.fine = s.amount
    x.plastic_kg += s.kg  // plastic seized = inspections + fines
  }
  const last = new Map(db.rows(`SELECT d.ulb_code, t.t, t.lat, t.lng FROM track t JOIN duties d ON d.id=t.duty_id
    WHERE d.date=? AND t.t = (SELECT MAX(t2.t) FROM track t2 WHERE t2.duty_id=t.duty_id)`, day).map(r => [r.ulb_code as string, r]))

  return [...ULBS].map(([code, x]) => {
    const sm = sms.get(code), d = duties.get(code), al = asg.get(code) ?? []
    const a = al.filter(g => g.kind !== 'toilet'), t = al.filter(g => g.kind === 'toilet')
    const status = !sm && !d ? 'no_marshal' : !d ? 'not_started' : !d.stop_at ? 'on_duty' : 'completed'
    const cell = (g: db.Row) => Object.fromEntries(CELL.map(k => [k, g[k]]))
    const l = last.get(code)
    return {
      code, name: x.n, district: x.d, zone: x.z, status,
      marshal: sm ? { id: sm.id, name: sm.name, mobile: sm.mobile, last_login: sm.last_login } : null,
      duty: d ? { start_at: d.start_at, stop_at: d.stop_at, start_inside: d.start_inside, stop_inside: d.stop_inside, dist_m: d.dist_m,
        hours: hours(d.start_at, d.stop_at) } : null,
      gvps: a.map(cell), toilets: t.map(cell),
      gvps_done: a.filter(g => g.status).length, gvps_verified: a.filter(g => g.verified).length,
      gvps_garbage: a.filter(g => g.status === 'garbage').length,
      toilets_done: t.filter(g => g.status).length, toilets_verified: t.filter(g => g.verified).length,
      toilets_dirty: t.filter(g => g.status === 'dirty').length,
      fines: fn.get(code) ?? { n: 0, amount: 0, pending: 0, flagged: 0, kg: 0 },
      inspections: ins.get(code) ?? { n: 0, viol: 0, fine: 0, plastic_kg: 0 },
      last_seen: l?.t ?? null, last_pos: l ? [l.lat, l.lng] : null,
    }
  })
}
type DayRow = ReturnType<typeof dayRows>[number]

export function kpis(rows: DayRow[]) {
  const marshals = rows.filter(r => r.marshal).length
  const n = (f: (r: DayRow) => unknown) => rows.filter(f).length
  const sum = (f: (r: DayRow) => number) => rows.reduce((s, r) => s + f(r), 0)
  return {
    ulbs: rows.length, marshals,
    started: n(r => r.duty), on_duty: n(r => r.status === 'on_duty'), completed: n(r => r.status === 'completed'),
    not_started: n(r => r.status === 'not_started'),
    gvps_required: marshals * GVPS_PER_DAY,
    gvps_done: sum(r => r.gvps_done), gvps_verified: sum(r => r.gvps_verified), gvps_garbage: sum(r => r.gvps_garbage),
    toilets_required: marshals * TOILETS_PER_DAY,
    toilets_done: sum(r => r.toilets_done), toilets_verified: sum(r => r.toilets_verified), toilets_dirty: sum(r => r.toilets_dirty),
    inspections: sum(r => r.inspections.n), violations: sum(r => r.inspections.viol),
    fine: round(sum(r => r.fines.amount)), fines: sum(r => r.fines.n),
    fines_pending: sum(r => r.fines.pending), fines_flagged: sum(r => r.fines.flagged),
    plastic_kg: round(sum(r => r.inspections.plastic_kg)),
    km: round(sum(r => r.duty?.dist_m || 0) / 1000, 1),
    started_outside: n(r => r.duty && r.duty.start_inside === 0),
  }
}

/** Every ULB for one day, with state totals */
router.get('/day', (req, res) => {
  const d = dayParam(req.query as Record<string, unknown>)
  const rows = dayRows(d)
  res.json({ date: d, kpis: kpis(rows), ulbs: rows })
})

/** One ULB on one day: duty, route, check photos, inspections, fines, last 30 days */
router.get('/ulb/:code', (req, res) => {
  const code = req.params.code, x = ULBS.get(code)
  if (!x) fail(404)
  const d = dayParam(req.query as Record<string, unknown>)
  const duty = db.one('SELECT * FROM duties WHERE ulb_code=? AND date=?', code, d)
  res.json({
    date: d, ulb: { code, name: x!.n, district: x!.d, zone: x!.z, bbox: x!.bb },
    marshal: db.one("SELECT id, name, mobile, last_login FROM users WHERE role='sm' AND ulb_code=? ORDER BY last_login DESC", code) ?? null,
    duty: duty ?? null,
    track: duty ? db.rows('SELECT t, lat, lng, acc FROM track WHERE duty_id=? ORDER BY t', duty.id) : [],
    assignments: db.rows('SELECT * FROM assignments WHERE ulb_code=? AND date=? ORDER BY slot', code, d)
      .map(a => ({ ...a, info: JSON.parse(a.info || '{}'), checks: JSON.parse(a.checks || '[]') })),
    inspections: db.rows('SELECT * FROM inspections WHERE ulb_code=? AND date=? ORDER BY t', code, d)
      .map(i => ({ ...i, violations: JSON.parse(i.violations || '[]') })),
    fines: fineQuery(d, d, code),
    history: db.rows(`SELECT d.date, d.start_at, d.stop_at, d.dist_m,
      (SELECT COUNT(*) FROM assignments a WHERE a.ulb_code=d.ulb_code AND a.date=d.date AND a.verified=1 AND a.kind!='toilet') verified,
      (SELECT COUNT(*) FROM assignments a WHERE a.ulb_code=d.ulb_code AND a.date=d.date AND a.verified=1 AND a.kind='toilet') toilets_verified,
      (SELECT COALESCE(SUM(amount),0) FROM fines f WHERE f.user_id=d.user_id AND f.date=d.date AND f.status!='rejected') fine
      FROM duties d WHERE d.ulb_code=? ORDER BY d.date DESC LIMIT 30`, code),
  })
})

/** Daily totals for the last N days */
router.get('/trend', (req, res) => {
  const days = num(req.query, 'days', { def: 30, min: 1, max: 120, int: true })
  const end = todayIst()
  const marshals = db.one("SELECT COUNT(DISTINCT ulb_code) n FROM users WHERE role='sm'")!.n as number
  const out = []
  for (let k = days - 1; k >= 0; k--) {
    const d = addDays(end, -k)
    const s = db.one('SELECT COUNT(*) started, SUM(stop_at IS NOT NULL) completed, COALESCE(SUM(dist_m),0) dist FROM duties WHERE date=?', d)!
    const g = db.one("SELECT COUNT(status) done, COALESCE(SUM(verified),0) verified FROM assignments WHERE date=? AND kind!='toilet'", d)!
    const t = db.one("SELECT COUNT(status) done, COALESCE(SUM(verified),0) verified FROM assignments WHERE date=? AND kind='toilet'", d)!
    const i = db.one("SELECT COUNT(*) n, COALESCE(SUM(plastic_kg),0) kg, SUM(status!='ok') viol FROM inspections WHERE date=?", d)!
    const f = db.one("SELECT COUNT(*) n, COALESCE(SUM(amount),0) amt, COALESCE(SUM(plastic_kg),0) kg FROM fines WHERE date=? AND status!='rejected'", d)!
    out.push({ date: d, marshals, started: s.started, completed: s.completed || 0,
      gvps_required: marshals * GVPS_PER_DAY, gvps_done: g.done, gvps_verified: g.verified,
      toilets_required: marshals * TOILETS_PER_DAY, toilets_done: t.done, toilets_verified: t.verified,
      inspections: i.n, violations: i.viol || 0, fines: f.n, fine: f.amt, plastic_kg: round(i.kg + f.kg), km: round(s.dist / 1000, 1) })
  }
  res.json(out)
})

export const OBJ_TXT: Record<string, string> = { gvp: 'Zero GVP', d2d: 'Door-to-door collection', vc: 'Visible cleanliness', legacy: 'Legacy waste',
  swm: 'Bulk waste generator (BWG)' }
const STATUS_TXT: Record<string, string> = { no_marshal: 'No marshal yet', not_started: 'Not started', on_duty: 'On duty', completed: 'Completed' }
const RES: Record<string, string> = { garbage: 'Garbage present', cleaned: 'Cleaned', clean: 'Clean', dirty: 'Dirty' }

/** Excel report for one day */
router.get('/export', async (req, res) => {
  const d = dayParam(req.query as Record<string, unknown>)
  const rows = dayRows(d)
  const ins = db.rows('SELECT * FROM inspections WHERE date=? ORDER BY ulb_code, t', d)
  const fs = fineQuery(d, d)
  const k = kpis(rows) as Record<string, number>
  const wb = new ExcelJS.Workbook()

  const ws = wb.addWorksheet('Summary')
  ws.addRow([`Swachhta Marshal daily report · ${d}`]).font = { bold: true, size: 14 }
  for (const [label, key] of [['ULBs', 'ulbs'], ['Marshals registered', 'marshals'], ['Started duty', 'started'], ['Completed (stopped)', 'completed'],
    ['Not started', 'not_started'], ['GVP checks required', 'gvps_required'], ['GVP checks done', 'gvps_done'],
    ['GVP checks verified (photo within range)', 'gvps_verified'], ['GVPs with garbage found', 'gvps_garbage'],
    ['Toilet checks required', 'toilets_required'], ['Toilet checks done', 'toilets_done'], ['Toilet checks verified', 'toilets_verified'],
    ['Toilets found dirty', 'toilets_dirty'], ['Inspections', 'inspections'], ['Violations', 'violations'], ['Fines (not rejected)', 'fines'],
    ['Fine amount, not rejected (Rs)', 'fine'], ['Fines waiting for review', 'fines_pending'], ['Single-use plastic seized (kg)', 'plastic_kg'],
    ['Distance covered (km)', 'km']]) ws.addRow([label, k[key]])
  ws.getColumn(1).width = 40

  const s = wb.addWorksheet('ULB status')
  const res_ = (x: db.Row | null) => !x ? '' : x.status ? RES[x.status] + (x.verified ? '' : ' (not verified)') : 'Pending'
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
  s.addRow(['ULB', 'District', 'Zone', 'Status', 'Marshal', 'Mobile', 'Start', 'Stop', 'Hours', 'Started inside ULB', 'Km', 'GVPs done', 'GVPs verified',
    ...range(GVPS_PER_DAY).flatMap(i => [`GVP ${i}`, `GVP ${i} result`]), 'Toilets done', 'Toilets verified',
    ...range(TOILETS_PER_DAY).flatMap(i => [`Toilet ${i}`, `Toilet ${i} result`]), 'Inspections', 'Violations', 'Fines', 'Fine amount (Rs)', 'Plastic (kg)'])
  const fills: Record<string, string> = { Completed: 'FFD9F2E3', 'On duty': 'FFFFF1D6', 'Not started': 'FFFDE2DF' }
  const sorted = [...rows].sort((a, b) => a.zone.localeCompare(b.zone) || a.district.localeCompare(b.district) || a.name.localeCompare(b.name))
  for (const r of sorted) {
    const pad = (xs: db.Row[], n: number) => [...xs, ...Array(n).fill(null)].slice(0, n) as (db.Row | null)[]
    const du = r.duty
    const row = s.addRow([r.name, r.district, r.zone, STATUS_TXT[r.status], r.marshal?.name ?? '', r.marshal?.mobile ?? '',
      (du?.start_at ?? '').slice(11, 16), (du?.stop_at ?? '').slice(11, 16), du?.hours ?? null,
      !du ? '' : du.start_inside ? 'Yes' : 'No', round((du?.dist_m || 0) / 1000), r.gvps_done, r.gvps_verified,
      ...pad(r.gvps, GVPS_PER_DAY).flatMap(x => [x?.label ?? '', res_(x)]), r.toilets_done, r.toilets_verified,
      ...pad(r.toilets, TOILETS_PER_DAY).flatMap(x => [x?.label ?? '', res_(x)]),
      r.inspections.n, r.inspections.viol, r.fines.n, r.fines.amount, r.inspections.plastic_kg])
    const fill = fills[STATUS_TXT[r.status]]
    if (fill) row.getCell(4).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } }
  }
  finishSheet(s, [30, 14, 12, 14, 26, 13, 7, 7, 7, 9, 7, 8, 8, ...range(GVPS_PER_DAY).flatMap(() => [16, 20]), 8, 8,
    ...range(TOILETS_PER_DAY).flatMap(() => [18, 16]), 10, 9, 8, 10, 9], 1)
  s.getRow(1).alignment = { wrapText: true, vertical: 'top' }

  const t = wb.addWorksheet('Inspections')
  t.addRow(['ULB', 'Time', 'Objective', 'Place', 'Status', 'Violations', 'Plastic (kg)', 'Remark', 'Latitude', 'Longitude', 'Inside ULB'])
  for (const i of ins) {
    t.addRow([ULBS.get(i.ulb_code)?.n ?? i.ulb_code, String(i.t).slice(11, 16), OBJ_TXT[i.objective] ?? i.objective, i.place, i.status,
      (JSON.parse(i.violations || '[]') as string[]).join(', '), i.plastic_kg, i.remark, i.lat, i.lng, i.inside ? 'Yes' : 'No'])
  }
  t.getRow(1).font = { bold: true }
  fillSheet(wb.addWorksheet('Fines'), fs)
  await sendXlsx(res, wb, `swachhta_marshal_${d}.xlsx`)
})
