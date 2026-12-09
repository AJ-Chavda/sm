/** ULB day status. Colours are the reserved status palette and always appear with an icon and a label. */
export type Status = 'completed' | 'on_duty' | 'not_started' | 'no_marshal'

export const STATUS: Record<Status, { label: string; col: string; icon: string; ink: string }> = {
  completed: { label: 'Completed', col: '#0aac23', icon: '✓', ink: '#ffffff' },
  on_duty: { label: 'On duty', col: '#fbb315', icon: '●', ink: '#0b0b0b' },
  not_started: { label: 'Not started', col: '#dc3c3d', icon: '✕', ink: '#ffffff' },
  no_marshal: { label: 'No marshal', col: '#c9ced6', icon: '–', ink: '#0b0b0b' },
}
export const STATUS_ORDER: Status[] = ['completed', 'on_duty', 'not_started', 'no_marshal']

export interface GvpCell { id: number; slot: number; kind: string; label: string; ref_id: string | null; lat: number; lng: number; status: 'cleaned' | 'garbage' | 'clean' | 'dirty' | null; verified: number | null; dist_m: number | null; photo_id: string | null; done_at: string | null; remark: string | null; info?: { address?: string; ward?: string; type?: string; name?: string; reported?: string }; checks?: string[] }
export interface DayRow {
  code: string; name: string; district: string; zone: string; status: Status
  marshal: { id: string; name: string; mobile: string | null; last_login: string } | null
  duty: { start_at: string; stop_at: string | null; start_inside: number; stop_inside: number | null; dist_m: number; hours: number | null } | null
  gvps: GvpCell[]; gvps_done: number; gvps_verified: number; gvps_garbage: number
  toilets: GvpCell[]; toilets_done: number; toilets_verified: number; toilets_dirty: number
  inspections: { n: number; viol: number; fine: number; plastic_kg: number }
  fines: { n: number; amount: number; pending: number; flagged: number }
  last_seen: string | null; last_pos: [number, number] | null
}
export interface Kpis {
  ulbs: number; marshals: number; started: number; on_duty: number; completed: number; not_started: number
  gvps_required: number; gvps_done: number; gvps_verified: number; gvps_garbage: number
  toilets_required: number; toilets_done: number; toilets_verified: number; toilets_dirty: number
  inspections: number; violations: number; fine: number; fines: number; fines_pending: number; fines_flagged: number
  plastic_kg: number; km: number; started_outside: number
}
export interface TrendDay { date: string; marshals: number; started: number; completed: number; gvps_required: number; gvps_done: number; gvps_verified: number; toilets_required: number; toilets_done: number; toilets_verified: number; inspections: number; violations: number; fines: number; fine: number; plastic_kg: number; km: number }

/** One GVP cell: what happened, as text + symbol (never colour alone). */
export function gvpState(g: GvpCell | undefined): { sym: string; text: string; cls: string } {
  if (!g) return { sym: '–', text: 'Not assigned', cls: 'mute' }
  if (!g.status) return { sym: '○', text: 'Pending', cls: 'mute' }
  const bad = g.status === 'garbage' || g.status === 'dirty'
  const word = { garbage: 'Garbage present', cleaned: 'Cleaned', clean: 'Clean', dirty: 'Dirty' }[g.status]
  if (!g.verified) return { sym: '?', text: `${word} · not verified`, cls: 'warn' }
  return bad ? { sym: '!', text: word, cls: 'bad' } : { sym: '✓', text: word, cls: 'good' }
}

/** A row of symbols, one per check, for the ULB table (symbol + colour + tooltip). */
export function cellsSummary(cs: GvpCell[]) {
  return cs.map(c => ({ ...gvpState(c), label: c.label }))
}
