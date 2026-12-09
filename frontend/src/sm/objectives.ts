/** Inspection objectives for Swachhta Marshals (SBM letter dated 28-09-2026), as in the field tool. */
export interface Objective { n: string; places: string[]; st: [string, string][]; viol?: boolean }

export const OBJECTIVES: Record<string, Objective> = {
  gvp: { n: 'Zero GVP', places: ['Existing GVP', 'New dumping spot'], st: [['ok', 'Cleaned / no garbage'], ['bad', 'Garbage present']] },
  d2d: { n: 'Door-to-door collection', places: ['Residential', 'Institution', 'Commercial unit'], st: [['ok', 'Collected, segregated'], ['mixed', 'Collected, not segregated'], ['bad', 'Not collected']], viol: true },
  vc: { n: 'Visible cleanliness', places: ['Road', 'Market', 'High footfall area', 'Tourist place', 'Public toilet / CTU', 'Other public place'], st: [['ok', 'Clean'], ['bad', 'Not clean']], viol: true },
  legacy: { n: 'Legacy waste', places: ['Legacy waste site', 'Remediated site'], st: [['ok', 'No re-dumping'], ['bad', 'Waste present / re-dumped']] },
  // key stays 'swm' so older records keep working; shown as BWG, with no sub-places
  swm: { n: 'Bulk waste generator (BWG)', places: [], st: [['ok', 'Compliant'], ['bad', 'Violation']], viol: true },
}

export const VIOLATIONS = ['Not segregating at source', 'Littering in public', 'Burning waste', 'Not giving to authorised collection', 'BWG: no on-site processing', 'Single-use plastic']

export const statusText = (obj: string, st: string) => OBJECTIVES[obj]?.st.find(s => s[0] === st)?.[1] ?? st

/** Figures the marshal reports daily in SSK. The admin charge is the total of today's fines (not rejected). */
export function sskFigures(ins: { objective: string; place: string; status: string; plastic_kg: number }[], gvpsDone: number, fineTotal: number) {
  const s = { props: 0, kg: 0, fine: fineTotal, gvph: gvpsDone, bwg: 0, viol: 0 }
  for (const o of ins) {
    if (o.objective === 'd2d' || o.objective === 'swm') s.props++
    s.kg += +o.plastic_kg || 0
    if (o.objective === 'gvp' || o.place === 'High footfall area') s.gvph++
    if (o.objective === 'swm' || o.place === 'Bulk waste generator (BWG)') s.bwg++
    if (o.status !== 'ok') s.viol++
  }
  s.kg = Math.round(s.kg * 10) / 10
  return s
}
