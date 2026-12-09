/** Convert the state's toilet list (Toilet_Location_ULB_wise.xlsx) into data/toilets.json.
 *
 *  Run (from backend/):  npm run import-toilets -- "../../Toilet_Location_ULB_wise.xlsx"
 *
 *  Expected columns (header row, any order): Toilet ID, ULB Code, ULB, District, Ward, Address, Latitude, Longitude.
 *  Coordinates typed without the decimal point (22420472 -> 22.420472) are repaired only when the repaired point falls
 *  inside the toilet's ULB. Toilets whose ULB code is not in the ULB master are placed in the ULB whose boundary contains
 *  them (ulb_by_location). Rows with missing / impossible coordinates are skipped and listed. Each toilet is checked
 *  against its ULB boundary (inside_ulb); toilets outside are kept but are not given to marshals as daily checks. */
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { BASE, DATA_DIR } from '../src/config.js'
import { ULBS, edgeDist, inside } from '../src/geo.js'

/** 22420472 -> 22.420472 (decimal point lost when typing). null if no placement of the point fits. */
function repair(v: number, lo: number, hi: number): number | null {
  if (lo <= v && v <= hi) return v
  const digits = String(Math.trunc(Math.abs(v)))
  for (const k of [2, 1]) {
    const x = Number(digits.slice(0, k) + '.' + digits.slice(k))
    if (lo <= x && x <= hi) return x
  }
  return null
}

const locate = (lat: number, lng: number) => [...ULBS].find(([, u]) => inside(u, lat, lng))?.[0] ?? null

/** cell value as plain text / number (formulas give their result) */
function val(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === 'object' && 'result' in v) return v.result
  if (v && typeof v === 'object' && 'richText' in v) return v.richText.map(t => t.text).join('')
  return v
}

async function main(file: string) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  const ws = wb.worksheets[0]
  const head = (ws.getRow(1).values as ExcelJS.CellValue[]).map(h => String(val(h) ?? '').trim().toLowerCase())
  const col: Record<string, number> = {}
  for (const k of ['toilet id', 'ulb code', 'ulb', 'ward', 'address', 'latitude', 'longitude']) {
    col[k] = head.indexOf(k)
    if (col[k] < 1) throw new Error(`Column "${k}" not found in the header row.`)
  }
  const out: Record<string, unknown>[] = [], skipped: string[] = [], unknown = new Set<string>(), seen = new Set<string>()
  for (let n = 2; n <= ws.rowCount; n++) {
    const row = ws.getRow(n), cell = (k: string) => val(row.getCell(col[k]).value)
    if (!row.hasValues) continue
    let tid = String(cell('toilet id') ?? '').trim(), ulb = String(cell('ulb code') ?? '').trim()
    let lat = Number(cell('latitude')), lng = Number(cell('longitude'))
    if (cell('latitude') === null || cell('longitude') === null || !Number.isFinite(lat) || !Number.isFinite(lng)) { skipped.push(`row ${n} ${tid}: no coordinates`); continue }
    const extra: Record<string, unknown> = {}
    const flat = repair(lat, 20, 25), flng = repair(lng, 68, 75)  // Gujarat bounding box
    if (flat === null || flng === null) { skipped.push(`row ${n} ${tid}: coordinates outside Gujarat (${lat}, ${lng})`); continue }
    if (flat !== lat || flng !== lng) {
      if (ULBS.has(ulb) && !inside(ULBS.get(ulb)!, flat, flng)) {
        skipped.push(`row ${n} ${tid}: coordinates look mistyped (${lat}, ${lng}); the repaired point is not inside the ULB`)
        continue
      }
      extra.coords_repaired = true
      lat = flat; lng = flng
    }
    if (!ULBS.has(ulb)) {
      const found = locate(lat, lng)
      if (!found) { unknown.add(ulb); continue }
      Object.assign(extra, { ulb_by_location: true, ulb_code_in_file: ulb })
      ulb = found
    }
    if (!tid || seen.has(tid)) tid = `${ulb}-row${n}`
    seen.add(tid)
    const u = ULBS.get(ulb)!, ins = inside(u, lat, lng)
    out.push({ id: tid, ulb, ward: String(cell('ward') ?? '').trim(), address: String(cell('address') ?? '').trim(),
      lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), inside_ulb: ins,
      ...(ins ? {} : { outside_m: Math.round(edgeDist(u, lat, lng)) }), ...extra })
  }
  const dest = path.join(DATA_DIR, 'toilets.json')
  fs.writeFileSync(dest, JSON.stringify({ as_of: new Date().toISOString().slice(0, 10), source: path.basename(file), toilets: out }))
  const ulbs = new Set(out.map(t => t.ulb))
  console.log(`${out.length} toilets in ${ulbs.size} ULBs -> ${dest}`)
  console.log(`  outside their ULB boundary: ${out.filter(t => !t.inside_ulb).length}`)
  console.log(`  coordinates repaired (missing decimal point): ${out.filter(t => t.coords_repaired).length}`)
  console.log(`  "Not in ULB Master" rows placed by location: ${out.filter(t => t.ulb_by_location).length}`)
  console.log(`  ULBs with no toilet in the file: ${[...ULBS.keys()].filter(c => !ulbs.has(c)).length}`)
  if (unknown.size) console.log(`  unknown ULB codes, point not inside any ULB (skipped): ${[...unknown].sort().join(', ')}`)
  for (const s of skipped) console.log('  skipped', s)
}

await main(process.argv[2] ?? path.resolve(BASE, '..', '..', 'Toilet_Location_ULB_wise.xlsx'))
