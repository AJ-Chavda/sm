/** DEMO DATA ONLY: fills a separate database with made-up marshals and 30 days of activity so the dashboard can be shown
 *  and tested. Never point DB_PATH at the real database when running this.
 *
 *  Run (from backend/, PowerShell):
 *    $env:DB_PATH='storage/demo.db'; $env:PHOTO_DIR='storage/demo_photos'; $env:FOOTFALL_FILE='storage/demo_footfall.json'; npm run seed-demo
 *  FOOTFALL_FILE: made-up high footfall areas, named "DEMO ...", because the real list comes from the portal.
 *  DEMO_ULBS (default 120) and DEMO_DAYS (default 30) make a smaller set. Needs the dev dependencies (jpeg-js). */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

if (!(process.env.DB_PATH ?? '').includes('demo')) {
  console.error('Refusing to run: set DB_PATH to a demo database (its name must contain "demo").')
  process.exit(1)
}
const { DATA_DIR, FOOTFALL_FILE, PHOTO_DIR, istIso, parseTime, todayIst, addDays } = await import('../src/config.js')
const { GVPS_BY_ULB, ULBS, hav, inside, readJson } = await import('../src/geo.js')
const jpegJs = (await import('jpeg-js')).default

/** small seeded random generator (mulberry32): the same demo every run */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const R = seeded(7)
const uni = (a: number, b: number) => a + (b - a) * R()
const int = (a: number, b: number) => Math.floor(uni(a, b + 1))
const choice = <T>(xs: T[]) => xs[Math.floor(R() * xs.length)]
const sample = <T>(xs: T[], n: number) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a.slice(0, n) }

// demo high footfall areas (the real ones come from the portal); written before the portal module reads the file
if (FOOTFALL_FILE.includes('demo')) {
  const r = seeded(11), cats = ['Market', 'Bus stand', 'Railway station', 'Hospital', 'College / university', 'Religious place', 'Mall']
  const places: unknown[] = []
  for (const [code, gs] of GVPS_BY_ULB) {
    const n = Math.min(gs.length, 3 + Math.floor(r() * 6))
    gs.slice(0, n).forEach((g, i) => {
      const cat = cats[Math.floor(r() * cats.length)]
      places.push({ id: `DEMO-${code}-${i + 1}`, ulb: code, name: `DEMO ${cat} ${i + 1}`, category: cat,
        lat: Math.round((g.lat + (r() - 0.5) * 0.008) * 1e6) / 1e6, lng: Math.round((g.lng + (r() - 0.5) * 0.008) * 1e6) / 1e6 })
    })
  }
  fs.mkdirSync(path.dirname(FOOTFALL_FILE), { recursive: true })
  fs.writeFileSync(FOOTFALL_FILE, JSON.stringify({ as_of: 'demo', source: 'DEMO places (not real)', places }))
}

const db = await import('../src/db.js')
const assign = await import('../src/assign.js')
db.db()

const N_ULBS = Number(process.env.DEMO_ULBS ?? 120), N_DAYS = Number(process.env.DEMO_DAYS ?? 30)
const codes = [...ULBS.keys()].sort()
const marshalUlbs = sample(codes, N_ULBS)
const now = Date.now(), MIN = 60_000

/** a plain coloured JPEG with a few random pixels (every demo photo is a different picture) */
function demoPhoto(rgb: [number, number, number]): Buffer {
  const w = 640, h = 480, data = Buffer.alloc(w * h * 4)
  for (let i = 0; i < data.length; i += 4) { data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255 }
  for (let i = w * 4 * 400; i < data.length; i += 4) { data[i] = 20; data[i + 1] = 24; data[i + 2] = 28 }  // dark band like a stamp
  crypto.randomBytes(96).copy(data, 0)
  return jpegJs.encode({ data, width: w, height: h }, 50).data
}

function savePhoto(uid: string, ulb: string, day: string, t: string, lat: number, lng: number, rgb: [number, number, number]) {
  const id = crypto.randomUUID().replace(/-/g, ''), rel = `${day}/${ulb}/${id}.jpg`, full = path.join(PHOTO_DIR, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  const data = demoPhoto(rgb)
  fs.writeFileSync(full, data)
  db.run('INSERT INTO photos(id,user_id,ulb_code,date,t,lat,lng,acc,inside,edge_m,path,bytes,sha256,taken_at,w,h) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, uid, ulb, day, t, lat, lng, 6, 1, 100, rel, data.length, crypto.createHash('sha256').update(data).digest('hex'), t, 640, 480)
  return id
}

const RATES = readJson<{ rates: { code: string; name: string }[] }>(path.join(DATA_DIR, 'fine_rates.json')).rates
const TOILET_CHECKS = ['Clean floor and pan', 'Water available', 'Lights working', 'Doors and latches work', 'Caretaker present', 'Separate section for women', 'Not smelling']
const SHOPS = ['Shree Ganesh Kirana', 'Jay Ambe Pan Parlour', 'Mahadev Tea Stall', 'Patel Vegetable Cart', 'Krishna Hardware', 'New Sagar Hotel', 'Om Sai Medical']
const FLAGS: Record<string, string> = { off_route: 'Far from the route walked around that time', late_upload: 'Uploaded more than 2 hours after the photo',
  burst: 'Many fines within 10 minutes', outside_ulb: 'Photo taken outside the ULB limit' }

db.tx(() => marshalUlbs.forEach((code, n) => db.run('INSERT OR IGNORE INTO users(id,name,role,ulb_code,mobile,last_login) VALUES (?,?,?,?,?,?)',
  `demo-sm-${code}`, `Demo Marshal ${String(n + 1).padStart(3, '0')}`, 'sm', code, null, istIso())))

const reliability = new Map(marshalUlbs.map(c => [c, uni(0.55, 0.98)]))
const today = todayIst()
for (let back = N_DAYS - 1; back >= 0; back--) {
  const day = addDays(today, -back)
  for (const code of marshalUlbs) {
    if (R() > reliability.get(code)!) continue
    const uid = `demo-sm-${code}`, u = ULBS.get(code)!
    const a = await assign.forDay(code, day)
    const start = parseTime(`${day}T08:00:00`) + int(0, 110) * MIN
    if (back === 0 && start > now) continue
    db.tx(() => {
      const g = a[0]
      const slat = g.lat + uni(-0.004, 0.004), slng = g.lng + uni(-0.004, 0.004)
      const did = db.run('INSERT INTO duties(user_id,ulb_code,date,start_at,start_lat,start_lng,start_acc,start_inside) VALUES (?,?,?,?,?,?,?,?)',
        uid, code, day, istIso(start), slat, slng, 7, inside(u, slat, slng) || R() < 0.9 ? 1 : 0).lastInsertRowid
      const pts: [number, number][] = [[slat, slng]]
      for (const x of a) for (let k = 1; k <= 6; k++) {
        const [plat, plng] = pts[pts.length - 1], f = k / 6
        pts.push([plat + (x.lat - plat) * f + uni(-0.0003, 0.0003), plng + (x.lng - plng) * f + uni(-0.0003, 0.0003)])
      }
      let t = start, dist = 0
      for (let i = 0; i < pts.length; i++) {
        t += int(3, 9) * MIN
        if (back === 0 && t > now) break
        db.run('INSERT INTO track(duty_id,t,lat,lng,acc) VALUES (?,?,?,?,?)', did, istIso(t), pts[i][0], pts[i][1], 6)
        if (i) dist += hav(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1])
      }
      db.run('UPDATE duties SET dist_m=? WHERE id=?', dist, did)

      for (const x of a) {
        if ((back === 0 && R() < 0.35) || R() < 0.08) continue  // some still pending / missed
        const far = R() < 0.1, d = far ? uni(80, 400) : uni(3, 40)
        let status: string, checks: string[] = []
        if (x.kind === 'toilet') {
          status = R() < 0.3 ? 'dirty' : 'clean'
          checks = TOILET_CHECKS.filter(() => R() < (status === 'dirty' ? 0.45 : 0.9))
        } else status = R() < (x.kind === 'gvp_pending' ? 0.45 : 0.12) ? 'garbage' : 'cleaned'
        const tt = istIso(start + int(40, 200) * MIN)
        const pid = savePhoto(uid, code, day, tt, x.lat, x.lng, ['garbage', 'dirty'].includes(status) ? [150, 90, 60] : [90, 140, 90])
        db.run('UPDATE assignments SET status=?, checks=?, remark=?, photo_id=?, done_at=?, done_by=?, dist_m=?, verified=? WHERE id=?',
          status, JSON.stringify(checks), 'Demo record', pid, tt, uid, Math.round(d * 10) / 10, far ? 0 : 1, x.id)
      }
      for (let k = int(0, 5); k > 0; k--) {
        const obj = choice(['d2d', 'vc', 'swm', 'swm', 'gvp', 'legacy']), bad = R() < 0.35
        const kg = bad && obj === 'swm' ? Math.round(uni(0.5, 6) * 10) / 10 : 0
        const tt = start + int(30, 300) * MIN
        if (back === 0 && tt > now) continue
        db.run(`INSERT INTO inspections(id,user_id,ulb_code,date,t,lat,lng,acc,inside,objective,place,status,violations,fine,receipt,plastic_kg,remark,photo_id)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          crypto.randomUUID().replace(/-/g, ''), uid, code, day, istIso(tt), slat, slng, 6, 1, obj, obj === 'd2d' ? 'Residential' : obj === 'vc' ? 'Market' : '',
          bad ? 'bad' : 'ok', JSON.stringify(kg ? ['Single-use plastic'] : bad ? ['Littering in public'] : []), 0, '', kg, 'Demo record', null)
      }
      const nf = choice([0, 0, 1, 1, 2, 3])
      for (let k = 0; k < nf; k++) {
        const r = choice(RATES.slice(0, -1)), tk = start + int(30, 300) * MIN
        if (back === 0 && tk > now) continue
        const tt = istIso(tk), flags = Object.keys(FLAGS).filter(() => R() < 0.04)
        const [lat, lng] = pts[Math.min(pts.length - 1, int(1, pts.length - 1))]
        const ev = savePhoto(uid, code, day, tt, lat, lng, [120, 100, 80])
        const amt = r.code === 'bwg' ? choice([5000, 10000, 25000]) : choice([0, 100, 200, 500, 500, 1000, 2000, 5000])
        const rc = amt ? savePhoto(uid, code, day, tt, lat, lng, [230, 230, 220]) : null
        const kg = r.code === 'plastic' ? Math.round(uni(0.5, 12) * 10) / 10 : 0
        const st = back < 3 ? 'pending' : flags.length && R() < 0.6 ? 'rejected' : 'approved'
        const id = crypto.randomUUID().replace(/-/g, '')
        db.run(`INSERT INTO fines(id,client_id,user_id,ulb_code,date,taken_at,received_at,lat,lng,acc,inside,edge_m,offence_code,offence_name,amount,
                offender_name,offender_mobile,offender_type,place,payment_mode,receipt_no,evidence_photo_id,receipt_photo_id,remark,flags,status,
                reviewed_by,reviewed_at,review_note,plastic_kg) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          id, id, uid, code, day, tt, tt, lat, lng, 6, flags.includes('outside_ulb') ? 0 : 1, 100, r.code, r.name, amt, choice(SHOPS),
          `9${int(100000000, 999999999)}`, choice(['Shop', 'Street vendor', 'Individual']), 'DEMO market road', 'cash',
          amt ? `DEMO-${code}-${day.replace(/-/g, '')}-${k + 1}` : '', ev, rc, 'Demo record', JSON.stringify(flags.map(f => ({ code: f, text: FLAGS[f] }))), st,
          st === 'pending' ? null : 'demo-state', st === 'pending' ? null : tt, st === 'rejected' ? 'Demo: photo not at the spot' : null, kg)
        db.run('INSERT INTO fine_audit(fine_id,t,user_id,action,note) VALUES (?,?,?,?,?)', id, tt, uid, 'created', null)
      }
      if (back > 0 || R() < 0.3) {
        const stop = start + uni(5, 8) * 3600_000
        if (!(back === 0 && stop > now)) db.run('UPDATE duties SET stop_at=?, stop_lat=?, stop_lng=?, stop_acc=?, stop_inside=1 WHERE id=?', istIso(stop), slat, slng, 6, did)
      }
    })
  }
  process.stdout.write(day + ' ')
}
console.log('\ndemo data ready')
