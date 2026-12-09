import { useEffect, useState } from 'react'
import { api, photoUrl } from '../lib/api'
import { PAYMENT, TOILET_TYPE, type Fine, type Places, type Ulb } from '../lib/types'
import { fmtD, fmtDur, hhmm, rs } from '../lib/geo'
import { UlbMap } from '../ui/UlbMap'
import { Icon } from '../ui/Icon'
import { OBJECTIVES, statusText } from '../sm/objectives'
import { STATUS, gvpState, type DayRow } from './status'
import { FST } from './Fines'

interface Detail {
  date: string
  ulb: { code: string; name: string; district: string; zone: string; bbox: Ulb['bb'] }
  marshal: { id: string; name: string; mobile: string | null; last_login: string } | null
  duty: { start_at: string; stop_at: string | null; start_inside: number; stop_inside: number | null; dist_m: number; start_lat: number; start_lng: number } | null
  track: { t: string; lat: number; lng: number }[]
  assignments: DayRow['gvps']
  inspections: { id: string; t: string; objective: string; place: string; status: string; violations: string[]; fine: number; receipt: string; plastic_kg: number; remark: string; photo_id: string | null; lat: number; lng: number; inside: number }[]
  fines: Fine[]
  history: { date: string; start_at: string; stop_at: string | null; dist_m: number; verified: number; toilets_verified: number; fine: number }[]
}

function Photo({ id, alt }: { id: string | null; alt: string }) {
  const [u, setU] = useState('')
  useEffect(() => { if (id) photoUrl(id).then(setU).catch(() => setU('')) }, [id])
  if (!id) return <div className="ph none">No photo</div>
  return u ? <a href={u} target="_blank" rel="noopener"><img className="ph" src={u} alt={alt} /></a> : <div className="ph none"><Icon n="spinner" size={16} /></div>
}

/** Side panel for one ULB on the selected day. */
export function UlbDrawer({ code, date, row, geo, onClose }: { code: string; date: string; row?: DayRow; geo: Ulb | null; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [places, setPlaces] = useState<Places | null>(null)
  useEffect(() => { setD(null); api<Detail>(`/api/admin/ulb/${code}?date=${date}`).then(setD).catch(() => {}) }, [code, date])
  useEffect(() => { setPlaces(null); api<Places>(`/api/places/${code}`).then(setPlaces).catch(() => {}) }, [code])
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [onClose])
  const s = row ? STATUS[row.status] : null
  const gvs = (d?.assignments ?? []).filter(a => a.kind !== 'toilet'), tls = (d?.assignments ?? []).filter(a => a.kind === 'toilet')
  return (
    <aside className="drawer" role="dialog" aria-label={row?.name}>
      <div className="dr-h">
        <div><h2>{row?.name ?? code}</h2><div className="note">{row?.district} district · {row?.zone} zone</div></div>
        <button className="iconbtn" onClick={onClose} aria-label="Close"><Icon n="close" /></button>
      </div>
      {s && <div className="dr-status"><span className="spill" style={{ background: s.col, color: s.ink }}>{s.icon} {s.label}</span>
        {d?.marshal ? <span><Icon n="user" size={16} /> {d.marshal.name}{d.marshal.mobile ? <> · <a href={`tel:${d.marshal.mobile}`}>{d.marshal.mobile}</a></> : null}</span> : <span className="note">No marshal has signed in for this ULB yet</span>}
      </div>}
      {!d ? <p className="note pad"><Icon n="spinner" size={16} /> Loading…</p> : <>
        <div className="dr-stats">
          <div><b>{d.duty ? hhmm(d.duty.start_at) : '—'}</b><span>start{d.duty && !d.duty.start_inside ? ' · outside ULB' : ''}</span></div>
          <div><b>{d.duty?.stop_at ? hhmm(d.duty.stop_at) : d.duty ? 'on duty' : '—'}</b><span>stop</span></div>
          <div><b>{d.duty ? fmtDur((d.duty.stop_at ? new Date(d.duty.stop_at).getTime() : Date.now()) - new Date(d.duty.start_at).getTime()) : '—'}</b><span>hours</span></div>
          <div><b>{d.duty ? fmtD(d.duty.dist_m) : '—'}</b><span>route</span></div>
        </div>
        <UlbMap ulb={geo} places={places} height="420px" track={d.track.map(p => [p.lat, p.lng])}
          targets={[...gvs.map((a, i) => ({ a, text: String(i + 1) })), ...tls.map((a, i) => ({ a, text: `T${i + 1}` }))].map(({ a, text }) => ({ id: a.id, lat: a.lat, lng: a.lng, label: a.label, text, toilet: a.kind === 'toilet',
            state: !a.status ? 'todo' as const : a.status === 'garbage' || a.status === 'dirty' ? 'garbage' as const : a.verified ? 'done' as const : 'unverified' as const }))}
          spots={[...d.inspections.filter(i => i.lat).map(i => ({ id: i.id, lat: i.lat, lng: i.lng, bad: i.status !== 'ok' })), ...d.fines.map(f => ({ id: f.id, lat: f.lat, lng: f.lng, bad: true }))]} />

        <h3 className="dr-sec">Random GVPs for the day <span className="note">{gvs.filter(a => a.verified).length}/{gvs.length} verified</span></h3>
        {!d.assignments.length && <p className="note">The marshal has not opened the app on this day, so no checks were drawn.</p>}
        <div className="gvp-grid">{gvs.map(a => <CheckCard key={a.id} a={a} />)}</div>
        {tls.length > 0 && <>
          <h3 className="dr-sec">Toilets for the day <span className="note">{tls.filter(a => a.verified).length}/{tls.length} verified</span></h3>
          <div className="gvp-grid">{tls.map(a => <CheckCard key={a.id} a={a} />)}</div>
        </>}

        <h3 className="dr-sec">Fines <span className="note">{d.fines.length ? `${d.fines.length} · ${rs(d.fines.filter(f => f.status !== 'rejected').reduce((s, f) => s + f.amount, 0))}` : ''}</span></h3>
        {!d.fines.length ? <p className="note">None recorded.</p> : <ul className="dr-ins">{d.fines.map(f => (
          <li key={f.id}><Photo id={f.evidence_photo_id} alt={f.offence_name} />
            <div><b>{rs(f.amount)} · {f.offence_name}</b> <span className="note">· {hhmm(f.taken_at)}</span>
              <div className="small">{f.offender_name}{f.plastic_kg ? ` · ${f.plastic_kg} kg seized` : ''}{f.receipt_no ? ` · ${PAYMENT[f.payment_mode]} · receipt ${f.receipt_no}` : ' · no charge'}</div>
              <div className={'small gs ' + FST[f.status].cls}>{FST[f.status].sym} {FST[f.status].label}{f.flags.length ? <span className="warnc"> · ⚑ {f.flags.map(x => x.text).join('; ')}</span> : null}</div>
              <a className="small" href="/admin#fines">Review in Fines tab →</a></div></li>))}</ul>}

        <h3 className="dr-sec">Inspections <span className="note">{d.inspections.length}</span></h3>
        {!d.inspections.length ? <p className="note">None recorded.</p> : <ul className="dr-ins">{d.inspections.map(i => (
          <li key={i.id}><Photo id={i.photo_id} alt={OBJECTIVES[i.objective]?.n || i.objective} />
            <div><b>{OBJECTIVES[i.objective]?.n}</b> <span className="note">· {i.place} · {hhmm(i.t)}</span>
              <div className={'small ' + (i.status === 'ok' ? 'good' : 'bad')}>{i.status === 'ok' ? '✓' : '✕'} {statusText(i.objective, i.status)}</div>
              {i.violations.length > 0 && <div className="small">{i.violations.join(', ')}</div>}
              <div className="small note">{i.plastic_kg ? `${i.plastic_kg} kg plastic · ` : ''}{i.inside ? 'inside ULB' : 'OUTSIDE ULB'}</div>
              {i.remark && <div className="small">{i.remark}</div>}</div></li>))}</ul>}

        <h3 className="dr-sec">Last 30 duty days</h3>
        {!d.history.length ? <p className="note">No duty days yet.</p> : <table className="mini"><thead><tr><th>Date</th><th>Start</th><th>Stop</th><th>Route</th><th>GVPs ✓</th><th>Toilets ✓</th><th>Fines</th></tr></thead>
          <tbody>{d.history.map(h => <tr key={h.date}><td>{new Date(h.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td><td>{hhmm(h.start_at)}</td><td>{h.stop_at ? hhmm(h.stop_at) : '—'}</td><td>{fmtD(h.dist_m)}</td><td>{h.verified}</td><td>{h.toilets_verified}</td><td>{h.fine ? rs(h.fine) : '—'}</td></tr>)}</tbody></table>}
      </>}
    </aside>
  )
}

function CheckCard({ a }: { a: DayRow['gvps'][number] }) {
  const g = gvpState(a), t = a.kind === 'toilet'
  const kind = t ? [TOILET_TYPE[a.info?.type || ''] || 'Toilet', a.info?.ward && `Ward ${a.info.ward}`].filter(Boolean).join(' · ')
    : a.kind === 'gvp_pending' ? 'Pending on portal' : a.kind === 'gvp_cleaned' ? 'Cleaned on portal' : 'Random point'
  return (
    <div className="gcard">
      <Photo id={a.photo_id} alt={a.label} />
      <div className="gc-b"><b>{a.label}</b><div className={'gs ' + g.cls}>{g.sym} {g.text}</div>
        {t && a.info?.address && <div className="small">{a.info.address}</div>}
        <div className="small note">{kind}{a.done_at ? ` · ${hhmm(a.done_at)}` : ''}{a.dist_m != null ? ` · photo ${fmtD(a.dist_m)} away` : ''}</div>
        {t && a.status && <div className="small note">OK: {a.checks?.length ? a.checks.join(', ') : 'nothing ticked'}</div>}
        {a.remark && <div className="small">{a.remark}</div>}</div>
    </div>
  )
}
