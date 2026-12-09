/** Daily random checks for each ULB: GVPS_PER_DAY GVPs + TOILETS_PER_DAY public toilets.
 *
 *  Drawn the first time anyone from the ULB opens the app that day (or when the state dashboard asks), then fixed for
 *  the day, so the marshal cannot reshuffle them. The draw uses the operating system's random source.
 *
 *  GVPs (list from the portal, see portal.ts):
 *    1. pending GVPs (garbage still reported), skipping ones drawn in the last COOLDOWN_DAYS when possible;
 *    2. if there are not enough, cleaned GVPs (to check nobody dumps again);
 *    3. if the ULB has no GVPs at all, random check points inside the ULB boundary.
 *  Toilets (Toilet_Location_ULB_wise.xlsx -> data/toilets.json, or the portal): toilets inside the ULB boundary,
 *  skipping recent ones when possible. A ULB with no toilets on record gets fewer checks (never fake toilets). */
import crypto from 'node:crypto'
import { COOLDOWN_DAYS, GVPS_PER_DAY, TOILETS_PER_DAY, addDays } from './config.js'
import * as db from './db.js'
import { ULBS, randomPoint } from './geo.js'
import * as portal from './portal.js'

/** [0, 1) from the operating system's random source */
const sysRand = () => crypto.randomBytes(6).readUIntBE(0, 6) / 2 ** 48

function sample<T>(pool: T[], n: number): T[] {
  const a = [...pool]
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, Math.max(0, n))
}

function pick<T extends { key: string }>(pool: T[], recent: Set<string>, n: number): T[] {
  const chosen = sample(pool.filter(g => !recent.has(g.key)), n)
  if (chosen.length < n) chosen.push(...sample(pool.filter(g => !chosen.includes(g)), n - chosen.length))  // allow recent ones too
  return chosen
}

export function parseAssignment(a: db.Row) {
  a.info = JSON.parse(a.info || '{}')
  a.checks = JSON.parse(a.checks || '[]')
  return a
}

const list = (ulb: string, day: string) =>
  db.rows('SELECT * FROM assignments WHERE ulb_code=? AND date=? ORDER BY slot', ulb, day).map(parseAssignment)

export async function forDay(ulb: string, day: string) {
  const have = list(ulb, day)
  if (have.length) return have

  const since = addDays(day, -COOLDOWN_DAYS)
  const recent = new Set(db.rows<{ ref_key: string }>('SELECT ref_key FROM assignments WHERE ulb_code=? AND date>=? AND ref_key IS NOT NULL', ulb, since).map(r => r.ref_key))

  const allg = (await portal.places<portal.Gvp>('gvps', ulb)).items
  const inUlb = allg.filter(g => g.inside_ulb)
  const gs = inUlb.length ? inUlb : allg
  const picks: ['gvp_pending' | 'gvp_cleaned', portal.Gvp][] = pick(gs.filter(g => g.status === 'P'), recent, GVPS_PER_DAY).map(g => ['gvp_pending', g])
  if (picks.length < GVPS_PER_DAY) picks.push(...pick(gs.filter(g => g.status === 'C'), recent, GVPS_PER_DAY - picks.length).map(g => ['gvp_cleaned', g] as ['gvp_cleaned', portal.Gvp]))

  const out: unknown[][] = []
  let slot = 0
  for (let i = 0; i < GVPS_PER_DAY; i++) {
    slot++
    if (i < picks.length) {
      const [kind, g] = picks[i]
      const name = g.name && g.name !== g.id ? g.name : ''
      out.push([ulb, day, slot, kind, g.key, g.id, g.lat, g.lng, g.id.toUpperCase().startsWith('GVP') ? g.id : `GVP ${g.id}`,
        JSON.stringify({ name, reported: g.reported ?? '', portal_status: g.status })])
    } else {
      const [lat, lng] = randomPoint(ULBS.get(ulb)!, sysRand)
      out.push([ulb, day, slot, 'point', null, null, lat, lng, `Random check point ${slot}`, '{}'])
    }
  }

  const ts = (await portal.places<portal.Toilet>('toilets', ulb)).items.filter(t => t.inside_ulb)
  for (const t of pick(ts, recent, TOILETS_PER_DAY)) {
    slot++
    out.push([ulb, day, slot, 'toilet', t.key, t.id, t.lat, t.lng, `Toilet ${t.id}`, JSON.stringify({ address: t.address, ward: t.ward, type: t.type })])
  }
  try {
    db.tx(() => {
      for (const r of out) db.run('INSERT INTO assignments(ulb_code,date,slot,kind,ref_key,ref_id,lat,lng,label,info) VALUES (?,?,?,?,?,?,?,?,?,?)', ...r)
    })
  } catch (e) {
    if (!/UNIQUE/.test(String(e))) throw e  // another request drew them at the same moment: keep theirs
  }
  return list(ulb, day)
}
