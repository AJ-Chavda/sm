/** ULB as the app receives it from /api/geo/ulb/{code}: boundary polygons in [lng, lat]. */
export interface Ulb {
  c: string
  n: string
  d: string
  z?: string
  g: number[][][][]
  bb: [number, number, number, number]
}

export interface User { id: string; name: string; role: 'sm' | 'state_admin'; ulb_code: string | null; ulb_name: string | null }

export type CheckStatus = 'cleaned' | 'garbage' | 'clean' | 'dirty'
export interface Assignment {
  id: number
  slot: number
  kind: 'gvp_pending' | 'gvp_cleaned' | 'point' | 'toilet'
  ref_id: string | null
  label: string
  lat: number
  lng: number
  info: { name?: string; reported?: string; portal_status?: string; address?: string; ward?: string; type?: string }
  status: CheckStatus | null
  checks: string[]
  remark: string | null
  photo_id: string | null
  done_at: string | null
  dist_m: number | null
  verified: number | null
}

export interface Duty {
  id: number
  date: string
  start_at: string
  start_inside: number
  stop_at: string | null
  dist_m: number
}

export interface Inspection {
  id: string
  t: string
  objective: string
  place: string
  status: 'ok' | 'mixed' | 'bad'
  violations: string[]
  fine: number
  receipt: string
  plastic_kg: number
  remark: string
  photo_id: string | null
  inside: number
}

export interface Today {
  date: string
  ulb: { code: string; name: string; district: string; zone: string }
  duty: Duty | null
  assignments: Assignment[]
  inspections: Inspection[]
  gvp_data_as_of: string
  gvp_source: 'portal' | 'portal-cache' | 'file'
  rules: { gvps_per_day: number; toilets_per_day: number; gvp_radius_m: number; need_acc_m: number; toilet_checks: string[] }
}

export const isToilet = (a: { kind: string }) => a.kind === 'toilet'
export const TOILET_TYPE: Record<string, string> = { CTB: 'Community toilet', PTB: 'Public toilet', URI: 'Urinal' }

/** Everything mapped for a ULB (GVPs and high footfall areas from the portal; toilets from the state Excel). */
export interface PlaceGvp { id: string; key: string; name: string; lat: number; lng: number; status: 'P' | 'C'; reported: string; inside_ulb: boolean }
export interface PlaceToilet { id: string; key: string; name: string; ward: string; address: string; type: string; lat: number; lng: number; inside_ulb: boolean }
export interface PlaceHfa { id: string; key: string; name: string; category: string; lat: number; lng: number; inside_ulb: boolean }
export interface PlaceList<T> { items: T[]; as_of: string; source: 'portal' | 'portal-cache' | 'file'; error: string | null }
export interface Places { gvps: PlaceList<PlaceGvp>; footfall: PlaceList<PlaceHfa>; toilets: PlaceList<PlaceToilet> }

export interface FineRate { code: string; name: string; min: number; max: number; active: number; updated_by?: string | null; updated_at?: string | null }
export interface FineFlag { code: string; text: string }
export interface Fine {
  id: string; client_id: string; user_id: string; ulb_code: string; date: string; taken_at: string; received_at: string
  lat: number; lng: number; acc: number; inside: number; edge_m: number
  offence_code: string; offence_name: string; amount: number
  offender_name: string; offender_mobile: string; offender_type: string; place: string
  payment_mode: 'cash' | 'upi' | 'echallan'; receipt_no: string
  evidence_photo_id: string; receipt_photo_id: string | null; plastic_kg: number; remark: string
  flags: FineFlag[]; status: 'pending' | 'approved' | 'rejected'
  reviewed_by: string | null; reviewed_at: string | null; review_note: string | null
  marshal_name?: string; ulb_name?: string; district?: string
}
export const PAYMENT: Record<Fine['payment_mode'], string> = { cash: 'Cash', upi: 'UPI', echallan: 'e-Challan' }
