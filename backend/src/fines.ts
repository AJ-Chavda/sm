/** Fines (administrative charges) with proof, and the checks that keep false entries out.
 *
 *  A fine needs, all checked on the server:
 *    - an evidence photo of the violation taken with the app camera (JPEG, at least MIN_PHOTO_PX), never uploaded before
 *      anywhere in the system (SHA-256);
 *    - GPS accuracy within NEED_ACC_M at the moment of the photo;
 *    - a photo time inside the marshal's duty (start .. stop) and not older than FINE_MAX_AGE_H;
 *    - an offence from the state's offence list; any amount from 0 up (no limits, as decided by the state office);
 *    - when the amount is more than 0: payment in cash, a receipt number not used before in the ULB and a receipt photo
 *      (a different picture from the evidence);
 *    - the offender's name, and a valid mobile if given. Plastic / material seized (kg) is recorded with the fine.
 *  Anything that passes but looks unusual is saved with flags for the state office to review: outside the ULB, away from
 *  the walked route, uploaded late, phone clock wrong, many fines in a few minutes, over the daily cap, odd hours.
 *  Marshals cannot edit or delete a fine; the state office approves or rejects it with a reason, and every action is
 *  kept in fine_audit. */
import { Router } from 'express'
import ExcelJS from 'exceljs'
import { marshal, stateAdmin } from './auth.js'
import { FINE_BURST_N, FINE_DAY_CAP, FINE_MAX_AGE_H, FINE_ROUTE_M, MIN_PHOTO_PX, NEED_ACC_M, addDays, isDay, istIso, nowIso,
  parseTime, todayIst } from './config.js'
import * as db from './db.js'
import { ULBS, hav } from './geo.js'
import { fail, file, num, round, str, upload } from './http.js'
import * as photos from './photos.js'

export const sm = Router()
sm.use(marshal)
export const adm = Router()
adm.use(stateAdmin)

export const PAYMENT: Record<string, string> = { cash: 'Cash' }                                     // only cash for new fines
export const PAYMENT_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', echallan: 'e-Challan' } // older records
export const OFFENDER_TYPES = ['Individual', 'Shop', 'Street vendor', 'Bulk waste generator', 'Institution', 'Construction site', 'Other']
const MOBILE = /^[6-9]\d{9}$/
export const FLAG_TEXT: Record<string, string> = {
  outside_ulb: 'Photo taken outside the ULB limit',
  off_route: 'Far from the route walked around that time',
  no_route: 'No route recorded around that time',
  late_upload: 'Uploaded more than 2 hours after the photo',
  clock: 'Phone clock differs from server time',
  burst: 'Many fines within 10 minutes',
  same_spot: 'Several fines at the same spot',
  day_cap: 'More fines than the daily limit',
  odd_hours: 'Photo taken before 6 am or after 10 pm',
}
const MIN = 60_000, HOUR = 3600_000

export const rates = (activeOnly = true) =>
  db.rows(`SELECT code,name,min,max,active,updated_by,updated_at FROM fine_rates ${activeOnly ? 'WHERE active=1' : ''} ORDER BY sort, name`)

export type Fine = db.Row & { flags: { code: string; text: string }[] }
const out = (f: db.Row): Fine => ({ ...f, flags: JSON.parse(f.flags || '[]') })

// ---------------------------------------------------------------- marshal
sm.get('/fine-rates', (_req, res) => { res.json({ rates: rates(), payment_modes: PAYMENT, offender_types: OFFENDER_TYPES }) })

/** This marshal's fines (default: today) */
sm.get('/fines', (req, res) => {
  const days = num(req.query, 'days', { def: 1, min: 1, max: 60, int: true })
  res.json(db.rows('SELECT * FROM fines WHERE user_id=? AND date>=? ORDER BY taken_at DESC', req.user!.id, addDays(todayIst(), -(days - 1))).map(out))
})

/** Record a fine with its evidence photo (and receipt photo when an amount is charged). */
sm.post('/fines', upload, (req, res) => {
  const u = req.user!, b = req.body ?? {}, now = Date.now()
  const clientId = str(b, 'client_id', { required: true, min: 8, max: 64 })
  const offence = str(b, 'offence_code', { required: true })
  const amount = num(b, 'amount', { required: true, min: 0 })
  const kg = num(b, 'plastic_kg', { def: 0, min: 0, max: 100000 })
  const lat = num(b, 'lat', { required: true, min: -90, max: 90 }), lng = num(b, 'lng', { required: true, min: -180, max: 180 })
  const acc = num(b, 'acc', { required: true, min: 0 })
  const takenAt = str(b, 'taken_at', { required: true }), deviceNow = str(b, 'device_now'), payment = str(b, 'payment_mode', { def: 'cash' })
  if (!file(req, 'evidence')) fail(422, 'Take a photo of the violation.')

  const old = db.one('SELECT * FROM fines WHERE client_id=? AND user_id=?', clientId, u.id)  // a retried upload (lost answer)
  if (old) return void res.json(out(old))

  // ---- the facts on the form
  const name = str(b, 'offender_name', { required: true }).trim().slice(0, 80)
  let receiptNo = str(b, 'receipt_no').trim().toUpperCase().slice(0, 40)
  const remark = str(b, 'remark').trim().slice(0, 500), place = str(b, 'place').trim().slice(0, 120)
  const m = str(b, 'offender_mobile'), mobile = m.trim() ? m.replace(/\D/g, '').slice(-10) : ''
  let type = str(b, 'offender_type', { def: 'Individual' })
  if (name.length < 2) fail(422, "Write the offender's name (or shop name).")
  if (mobile && !MOBILE.test(mobile)) fail(422, 'Mobile number must be 10 digits starting with 6, 7, 8 or 9.')
  const charged = amount > 0
  let receipt = file(req, 'receipt')
  if (charged && !PAYMENT[payment]) fail(422, 'Only cash payment is accepted.')
  if (charged && receiptNo.length < 3) fail(422, 'Write the receipt number.')
  if (charged && !receipt) fail(422, 'Take a photo of the receipt.')
  if (!charged) { receiptNo = ''; receipt = undefined }
  if (amount === 0 && kg === 0 && remark.length < 10) fail(422, 'Amount is 0 and nothing seized: describe the action taken in the remark.')
  if (!OFFENDER_TYPES.includes(type)) type = 'Other'
  if (acc > NEED_ACC_M) fail(422, `GPS was ±${Math.round(acc)} m. A fine needs GPS within ±${NEED_ACC_M} m. Retake the photo in the open.`)
  let tk = 0
  try { tk = parseTime(takenAt) } catch { fail(422, 'Photo time missing.') }
  if (tk > now + 5 * MIN) fail(422, 'Photo time is in the future. Set the phone clock to automatic.')
  if (now - tk > FINE_MAX_AGE_H * HOUR) fail(422, `Photo is older than ${FINE_MAX_AGE_H} hours and cannot be used for a fine.`)

  const ev = photos.readJpeg(file(req, 'evidence'), { minPx: MIN_PHOTO_PX, what: 'Evidence photo' })
  const rc = receipt ? photos.readJpeg(receipt, { minPx: MIN_PHOTO_PX, what: 'Receipt photo' }) : null
  if (rc && ev.sha === rc.sha) fail(422, 'Evidence photo and receipt photo are the same picture.')

  const tkIso = istIso(tk), day = tkIso.slice(0, 10)
  const saved = db.tx(() => {
    const r = db.one('SELECT * FROM fine_rates WHERE code=? AND active=1', offence)
    if (!r) fail(422, 'Unknown offence. Refresh the app.')
    if (offence === 'other' && remark.length < 10) fail(422, 'For "Other", describe the violation in the remark.')
    const d = db.one('SELECT * FROM duties WHERE user_id=? AND date=?', u.id, day)
    if (!d) fail(409, 'No duty on the day of this photo. Start duty before recording fines.')
    if (tk < parseTime(d!.start_at) - 5 * MIN || (d!.stop_at && tk > parseTime(d!.stop_at) + 5 * MIN)) fail(409, 'Photo was taken outside duty time.')
    if (receiptNo && db.one('SELECT 1 FROM fines WHERE ulb_code=? AND receipt_no=?', u.ulb_code, receiptNo)) fail(409, `Receipt no. ${receiptNo} is already used in this ULB.`)
    for (const [p, what] of [[ev, 'evidence photo'], [rc, 'receipt photo']] as const) {
      if (p && photos.seenBefore(p.sha)) fail(409, `This ${what} was already uploaded before. Take a new photo.`)
    }

    // ---- checks that only raise a flag
    const flags: string[] = []
    const near = db.rows('SELECT t, lat, lng FROM track WHERE duty_id=?', d!.id).filter(p => Math.abs(parseTime(p.t) - tk) <= 15 * MIN)
    if (!near.length) flags.push('no_route')
    else if (Math.min(...near.map(p => hav(p.lat, p.lng, lat, lng))) > FINE_ROUTE_M) flags.push('off_route')
    if (now - tk > 2 * HOUR) flags.push('late_upload')
    try { if (deviceNow && Math.abs(parseTime(deviceNow) - now) > 10 * MIN) flags.push('clock') } catch { /* unreadable: ignore */ }
    const mine = db.rows('SELECT taken_at, lat, lng FROM fines WHERE user_id=? AND date=?', u.id, day)
    if (mine.filter(f => Math.abs(parseTime(f.taken_at) - tk) <= 10 * MIN).length + 1 >= FINE_BURST_N) flags.push('burst')
    if (mine.filter(f => hav(f.lat, f.lng, lat, lng) <= 15).length >= 2) flags.push('same_spot')
    if (mine.length + 1 > FINE_DAY_CAP) flags.push('day_cap')
    const hour = Number(tkIso.slice(11, 13))
    if (!(hour >= 6 && hour < 22)) flags.push('odd_hours')

    const nowS = istIso(now)
    const pe = photos.store(u, day, ev, lat, lng, acc, nowS, tkIso)
    const pr = rc ? photos.store(u, day, rc, lat, lng, acc, nowS, tkIso) : null
    if (!pe.inside) flags.unshift('outside_ulb')
    const id = photos.newId()
    db.run(`INSERT INTO fines(id,client_id,user_id,ulb_code,date,taken_at,received_at,lat,lng,acc,inside,edge_m,offence_code,offence_name,amount,
            offender_name,offender_mobile,offender_type,place,payment_mode,receipt_no,evidence_photo_id,receipt_photo_id,remark,flags,plastic_kg)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, clientId, u.id, u.ulb_code, day, tkIso, nowS, lat, lng, acc, pe.inside, pe.edge_m, r!.code, r!.name, round(amount), name, mobile, type, place,
      'cash', receiptNo, pe.id, pr?.id ?? null, remark, JSON.stringify(flags.map(code => ({ code, text: FLAG_TEXT[code] }))), round(kg))
    db.run('INSERT INTO fine_audit(fine_id,t,user_id,action,note) VALUES (?,?,?,?,?)', id, nowS, u.id, 'created', null)
    return db.one('SELECT * FROM fines WHERE id=?', id)!
  })
  res.json(out(saved))
})

// ---------------------------------------------------------------- state office
export function range(q: Record<string, unknown>): [string, string] {
  const to = str(q, 'to') || todayIst(), from = str(q, 'from') || to
  if (!isDay(from) || !isDay(to)) fail(422, 'Dates must be YYYY-MM-DD.')
  return [from, to]
}

export function query(from: string, to: string, ulb?: string, status?: string, flagged = false) {
  let sql = 'SELECT f.*, u.name marshal_name FROM fines f LEFT JOIN users u ON u.id=f.user_id WHERE f.date BETWEEN ? AND ?'
  const args: unknown[] = [from, to]
  if (ulb) { sql += ' AND f.ulb_code=?'; args.push(ulb) }
  if (status) { sql += ' AND f.status=?'; args.push(status) }
  if (flagged) sql += " AND f.flags != '[]'"
  return db.rows(sql + ' ORDER BY f.taken_at DESC', ...args).map(f => {
    const x = ULBS.get(f.ulb_code)
    return { ...out(f), ulb_name: x?.n ?? f.ulb_code, district: x?.d ?? '' } as Fine
  })
}
export type FineOut = Fine

export function summary(fs: FineOut[]) {
  const live = fs.filter(f => f.status !== 'rejected')
  const by = new Map<string, { n: number; amount: number; kg: number }>()
  for (const f of live) {
    const s = by.get(f.offence_name) ?? { n: 0, amount: 0, kg: 0 }
    s.n++; s.amount += f.amount; s.kg += f.plastic_kg || 0
    by.set(f.offence_name, s)
  }
  const sum = (xs: FineOut[], k: 'amount' | 'plastic_kg') => round(xs.reduce((s, f) => s + (f[k] || 0), 0))
  return {
    n: fs.length, amount: sum(live, 'amount'), plastic_kg: sum(live, 'plastic_kg'),
    approved: fs.filter(f => f.status === 'approved').length, approved_amount: sum(fs.filter(f => f.status === 'approved'), 'amount'),
    pending: fs.filter(f => f.status === 'pending').length, rejected: fs.filter(f => f.status === 'rejected').length,
    flagged: fs.filter(f => f.flags.length && f.status === 'pending').length, ulbs: new Set(live.map(f => f.ulb_code)).size,
    by_offence: [...by].map(([offence, v]) => ({ offence, ...v, amount: round(v.amount), kg: round(v.kg) })).sort((a, b) => b.amount - a.amount),
  }
}

const statusParam = (q: Record<string, unknown>) => {
  const s = str(q, 'status')
  if (s && !['pending', 'approved', 'rejected'].includes(s)) fail(422, 'status must be pending, approved or rejected.')
  return s || undefined
}

/** Fines in a date range, with totals (rejected fines are not counted in amounts). */
adm.get('/fines', (req, res) => {
  const q = req.query as Record<string, unknown>
  const [a, b] = range(q), ulb = str(q, 'ulb') || undefined, status = statusParam(q), flagged = ['1', 'true'].includes(str(q, 'flagged'))
  const fs = query(a, b, ulb, status, flagged)
  const all = status || flagged ? query(a, b, ulb) : fs
  res.json({ from: a, to: b, summary: summary(all), fines: fs })
})

/** One fine with its audit trail, the route around it, and earlier fines on the same offender. */
function fineDetail(id: string) {
  const f0 = db.one('SELECT f.*, u.name marshal_name, u.mobile marshal_mobile FROM fines f LEFT JOIN users u ON u.id=f.user_id WHERE f.id=?', id)
  if (!f0) fail(404)
  const f: Fine = out(f0!)
  const d = db.one('SELECT id FROM duties WHERE user_id=? AND date=?', f.user_id, f.date)
  return {
    ...f, ulb_name: ULBS.get(f.ulb_code)?.n ?? f.ulb_code,
    audit: db.rows('SELECT a.*, u.name user_name FROM fine_audit a LEFT JOIN users u ON u.id=a.user_id WHERE fine_id=? ORDER BY t', id),
    track: d ? db.rows('SELECT t, lat, lng FROM track WHERE duty_id=? ORDER BY t', d.id) : [],
    earlier: db.rows(`SELECT id, date, ulb_code, offence_name, amount, status FROM fines
      WHERE id != ? AND ((offender_mobile != '' AND offender_mobile = ?) OR (ulb_code = ? AND lower(offender_name) = lower(?)))
      ORDER BY taken_at DESC LIMIT 20`, id, f.offender_mobile, f.ulb_code, f.offender_name),
  }
}
adm.get('/fines/:id', (req, res) => { res.json(fineDetail(req.params.id)) })

/** Approve or reject a fine (reject needs a reason), or reopen it. */
adm.post('/fines/:id/review', (req, res) => {
  const action = str(req.body, 'action', { required: true, pattern: /^(approve|reject|reopen)$/ })
  const note = str(req.body, 'note', { max: 500 }).trim()
  if (action === 'reject' && note.length < 5) fail(422, 'Write the reason for rejecting.')
  const st = ({ approve: 'approved', reject: 'rejected', reopen: 'pending' } as Record<string, string>)[action]
  const me = req.user!, id = req.params.id
  db.tx(() => {
    if (!db.one('SELECT 1 FROM fines WHERE id=?', id)) fail(404)
    const t = nowIso()
    db.run('UPDATE fines SET status=?, reviewed_by=?, reviewed_at=?, review_note=? WHERE id=?', st, me.id, t, note || null, id)
    db.run('INSERT INTO fine_audit(fine_id,t,user_id,action,note) VALUES (?,?,?,?,?)', id, t, me.id, st, note || null)
  })
  res.json(fineDetail(id))
})

adm.get('/fine-rates', (_req, res) => { res.json(rates(false)) })

/** Replace the offence list (codes in use cannot be removed, only made inactive). Amounts have no limits. */
adm.put('/fine-rates', (req, res) => {
  if (!Array.isArray(req.body)) fail(422, 'Send the list of offences.')
  const body = (req.body as unknown[]).map(x => {
    const r = x as Record<string, unknown>
    return { code: str(r, 'code', { required: true, pattern: /^[a-z0-9_]{2,30}$/ }), name: str(r, 'name', { required: true, min: 3, max: 120 }).trim(),
      active: r.active === undefined ? true : Boolean(r.active) }
  })
  if (new Set(body.map(r => r.code)).size !== body.length) fail(422, 'Two offences have the same code.')
  const me = req.user!
  res.json(db.tx(() => {
    const keep = new Set(body.map(r => r.code))
    const gone = db.rows('SELECT code FROM fine_rates').map(r => r.code as string).filter(c => !keep.has(c))
    const used = new Set(db.rows('SELECT DISTINCT offence_code FROM fines').map(r => r.offence_code))
    const blocked = gone.filter(c => used.has(c)).sort()
    if (blocked.length) fail(409, `Offences already used in fines cannot be removed, set them inactive: ${blocked.join(', ')}`)
    for (const c of gone) db.run('DELETE FROM fine_rates WHERE code=?', c)
    const t = nowIso()
    body.forEach((r, i) => db.run(`INSERT INTO fine_rates(code,name,min,max,active,sort,updated_by,updated_at) VALUES (?,?,0,0,?,?,?,?)
      ON CONFLICT(code) DO UPDATE SET name=excluded.name, active=excluded.active, sort=excluded.sort,
      updated_by=excluded.updated_by, updated_at=excluded.updated_at`, r.code, r.name, r.active ? 1 : 0, i, me.name || me.id, t))
    return rates(false)
  }))
})

/** Excel of fines in a date range */
adm.get('/fines-export', async (req, res) => {
  const [a, b] = range(req.query as Record<string, unknown>)
  const fs = query(a, b)
  const wb = new ExcelJS.Workbook()
  fillSheet(wb.addWorksheet('Fines'), fs)
  const s = wb.addWorksheet('By offence')
  s.addRow(['Offence', 'Fines', 'Amount (Rs)', 'Seized (kg)'])
  for (const r of summary(fs).by_offence) s.addRow([r.offence, r.n, r.amount, r.kg])
  s.getRow(1).font = { bold: true }
  s.getColumn(1).width = 48
  await sendXlsx(res, wb, `fines_${a}_to_${b}.xlsx`)
})

export async function sendXlsx(res: import('express').Response, wb: ExcelJS.Workbook, name: string) {
  const buf = Buffer.from(await wb.xlsx.writeBuffer())
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"` })
  res.send(buf)
}

/** Bold header, widths, frozen first row (and `freezeCols` columns), filter on every column. */
export function finishSheet(ws: ExcelJS.Worksheet, widths: number[], freezeCols: number) {
  ws.getRow(1).font = { bold: true }
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
  ws.views = [{ state: 'frozen', xSplit: freezeCols, ySplit: 1 }]
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, ws.rowCount), column: ws.getRow(1).cellCount } }
}

export function fillSheet(ws: ExcelJS.Worksheet, fs: (FineOut & { marshal_name?: string })[]) {
  ws.addRow(['Date', 'Time', 'ULB', 'District', 'Marshal', 'Offence', 'Amount (Rs)', 'Seized (kg)', 'Offender', 'Mobile', 'Type', 'Place',
    'Paid by', 'Receipt no.', 'Review status', 'Flags', 'Inside ULB', 'GPS ±m', 'Latitude', 'Longitude', 'Remark', 'Review note'])
  for (const f of fs) {
    ws.addRow([f.date, f.taken_at.slice(11, 16), f.ulb_name, f.district, f.marshal_name, f.offence_name, f.amount, f.plastic_kg,
      f.offender_name, f.offender_mobile, f.offender_type, f.place, f.amount ? PAYMENT_LABEL[f.payment_mode] ?? f.payment_mode : '', f.receipt_no,
      f.status[0].toUpperCase() + f.status.slice(1), f.flags.map(x => x.text).join('; '), f.inside ? 'Yes' : 'No', f.acc, f.lat, f.lng,
      f.remark, f.review_note])
  }
  finishSheet(ws, [11, 7, 26, 14, 22, 34, 11, 10, 24, 12, 16, 24, 10, 16, 12, 40, 9, 7, 10, 10, 30, 30], 2)
}
