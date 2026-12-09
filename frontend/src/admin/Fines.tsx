import { useEffect, useMemo, useState } from 'react'
import { api, getSession, photoUrl } from '../lib/api'
import { PAYMENT, type Fine, type FineRate, type Ulb } from '../lib/types'
import { fmtD, hhmm, rs } from '../lib/geo'
import { Icon } from '../ui/Icon'
import { UlbMap } from '../ui/UlbMap'
import { ask } from '../ui/Dialog'

const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)
const back = (d: string, n: number) => new Date(new Date(d + 'T12:00:00Z').getTime() - n * 86400e3).toISOString().slice(0, 10)
interface Summary { n: number; amount: number; plastic_kg: number; approved: number; approved_amount: number; pending: number; rejected: number; flagged: number; ulbs: number; by_offence: { offence: string; n: number; amount: number; kg: number }[] }
interface Detail extends Fine { marshal_mobile?: string | null; audit: { t: string; action: string; note: string | null; user_name: string | null }[]; track: { t: string; lat: number; lng: number }[]; earlier: { id: string; date: string; ulb_code: string; offence_name: string; amount: number; status: Fine['status'] }[] }
type Filter = '' | 'review' | 'flagged' | 'approved' | 'rejected'

/** Review status: reserved status colours, always with a symbol and a word. */
export const FST: Record<Fine['status'], { label: string; sym: string; cls: string }> = {
  pending: { label: 'To review', sym: '○', cls: 'mute' }, approved: { label: 'Approved', sym: '✓', cls: 'good' }, rejected: { label: 'Rejected', sym: '✕', cls: 'bad' },
}

export function FinesAdmin() {
  const [to, setTo] = useState(istToday())
  const [from, setFrom] = useState(back(istToday(), 6))
  const [filter, setFilter] = useState<Filter>('review')
  const [district, setDistrict] = useState('')
  const [q, setQ] = useState('')
  const [data, setData] = useState<{ summary: Summary; fines: Fine[] } | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const [rates, setRates] = useState(false)

  const load = () => api<{ summary: Summary; fines: Fine[] }>(`/api/admin/fines?from=${from}&to=${to}`).then(d => { setData(d); setErr('') }).catch(e => setErr((e as Error).message))
  useEffect(() => { setData(null); load() }, [from, to])

  const districts = useMemo(() => [...new Set((data?.fines ?? []).map(f => f.district || ''))].filter(Boolean).sort(), [data])
  const rows = useMemo(() => {
    const k = q.trim().toLowerCase()
    return (data?.fines ?? []).filter(f =>
      (filter === '' || (filter === 'review' ? f.status === 'pending' : filter === 'flagged' ? f.status === 'pending' && f.flags.length > 0 : f.status === filter))
      && (!district || f.district === district)
      && (!k || [f.ulb_name, f.marshal_name, f.offender_name, f.receipt_no, f.offender_mobile, f.offence_name].some(x => (x || '').toLowerCase().includes(k))))
  }, [data, filter, district, q])
  const s = data?.summary
  const maxOff = Math.max(1, ...(s?.by_offence ?? []).map(o => o.amount))
  const preset = (n: number) => { setTo(istToday()); setFrom(back(istToday(), n - 1)) }

  async function exportXlsx() {
    const r = await fetch(`/api/admin/fines-export?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${getSession()!.token}` } })
    if (!r.ok) return setErr('Export failed')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await r.blob())
    a.download = `fines_${from}_to_${to}.xlsx`
    a.click()
  }

  return (
    <>
      <div className="filters">
        <div className="datenav range">
          <input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} aria-label="From date" />
          <span className="note">to</span>
          <input type="date" value={to} min={from} max={istToday()} onChange={e => e.target.value && setTo(e.target.value)} aria-label="To date" />
        </div>
        <div className="stchips">{[[1, 'Today'], [7, '7 days'], [30, '30 days']].map(([n, l]) => (
          <button key={n} className={to === istToday() && from === back(istToday(), (n as number) - 1) ? 'on' : ''} onClick={() => preset(n as number)}>{l}</button>))}</div>
        <select value={district} onChange={e => setDistrict(e.target.value)} aria-label="District"><option value="">All districts</option>{districts.map(d => <option key={d}>{d}</option>)}</select>
        <div className="fsearch"><Icon n="search" size={16} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="ULB, marshal, offender, receipt no." aria-label="Search fines" /></div>
        <div className="dt-right">
          <button className="btn ghost sm" onClick={() => setRates(true)}><Icon n="edit" size={16} /> Offence list</button>
          <button className="btn ghost sm" onClick={exportXlsx}><Icon n="download" size={16} /> Excel</button>
        </div>
      </div>
      {err && <p className="errbox">{err}</p>}
      {!data || !s ? <p className="note pad"><Icon n="spinner" size={16} /> Loading…</p> : <>
        <section className="kpis five">
          <div className="kpi hero"><span className="kl">Fines, not rejected</span><div className="kv"><b>{rs(s.amount)}</b><span>{s.n - s.rejected} fines · {s.ulbs} ULBs · {s.plastic_kg.toLocaleString('en-IN')} kg seized</span></div>
            <span className="note">{from === to ? new Date(from).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : `${new Date(from).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${new Date(to).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`}</span></div>
          <button className="kpi kbtn" onClick={() => setFilter('review')}><span className="kl">To review</span><div className="kv"><b>{s.pending}</b><span>fines</span></div><span className="note">Approve or reject with proof</span></button>
          <button className="kpi kbtn" onClick={() => setFilter('flagged')}><span className="kl">⚑ Flagged by checks</span><div className="kv"><b className={s.flagged ? 'warnc' : ''}>{s.flagged}</b><span>to review</span></div><span className="note">Off route, outside ULB, late, burst…</span></button>
          <button className="kpi kbtn" onClick={() => setFilter('approved')}><span className="kl">✓ Approved</span><div className="kv"><b>{rs(s.approved_amount)}</b><span>{s.approved} fines</span></div><span className="note">Checked by state office</span></button>
          <button className="kpi kbtn" onClick={() => setFilter('rejected')}><span className="kl">✕ Rejected</span><div className="kv"><b>{s.rejected}</b><span>fines</span></div><span className="note">Not counted in amounts</span></button>
        </section>

        <section className="grid2 fines">
          <div className="panel">
            <div className="ph-h"><h2>Fines <span className="note">{rows.length} of {s.n}</span></h2>
              <div className="stchips">{([['', 'All'], ['review', '○ To review'], ['flagged', '⚑ Flagged'], ['approved', '✓ Approved'], ['rejected', '✕ Rejected']] as [Filter, string][]).map(([k, l]) =>
                <button key={k || 'all'} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>)}</div></div>
            <div className="tablewrap"><table className="ut">
              <thead><tr><th>When</th><th>ULB · marshal</th><th>Offence</th><th>Offender</th><th>Amount</th><th>Seized</th><th>Receipt</th><th>Checks</th><th>Status</th></tr></thead>
              <tbody>{rows.slice(0, 500).map(f => { const st = FST[f.status]; return (
                <tr key={f.id} className={sel === f.id ? 'sel' : ''} onClick={() => setSel(f.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setSel(f.id)}>
                  <td>{new Date(f.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}<div className="note small">{hhmm(f.taken_at)}</div></td>
                  <td><b>{f.ulb_name}</b><div className="note small">{f.marshal_name}</div></td>
                  <td>{f.offence_name}</td>
                  <td>{f.offender_name}<div className="note small">{f.offender_type}</div></td>
                  <td><b>{rs(f.amount)}</b></td>
                  <td>{f.plastic_kg ? `${f.plastic_kg} kg` : '—'}</td>
                  <td className="small">{f.receipt_no ? <>{f.receipt_no}<div className="note">{PAYMENT[f.payment_mode]}</div></> : <span className="note">no charge</span>}</td>
                  <td>{f.flags.length ? <span className="warnc small" title={f.flags.map(x => x.text).join('\n')}>⚑ {f.flags.length === 1 ? f.flags[0].text : `${f.flags.length} flags`}</span> : <span className="gs good small">✓ passed</span>}</td>
                  <td><span className={'gs ' + st.cls}>{st.sym} {st.label}</span></td>
                </tr>) })}</tbody>
            </table>
              {!rows.length && <p className="note pad">No fines match. {filter === 'review' ? 'Nothing is waiting for review.' : ''}</p>}
              {rows.length > 500 && <p className="note pad">Showing the first 500. Narrow the dates or download Excel for all.</p>}
            </div>
          </div>
          <div className="panel">
            <div className="ph-h"><h2>Amount by offence</h2><span className="note">not rejected</span></div>
            {!s.by_offence.length ? <p className="note">No fines in these dates.</p> : <ul className="hbars">{s.by_offence.map(o => (
              <li key={o.offence} title={`${o.offence}: ${rs(o.amount)} from ${o.n} fines${o.kg ? `, ${o.kg} kg seized` : ''}`}>
                <div className="hb-l"><span>{o.offence}</span><b>{rs(o.amount)}</b></div>
                <div className="hb-t"><i style={{ width: `${(o.amount / maxOff) * 100}%` }} /></div>
                <span className="note small">{o.n} fine{o.n > 1 ? 's' : ''}{o.kg ? ` · ${Math.round(o.kg * 10) / 10} kg seized` : ''}</span>
              </li>))}</ul>}
          </div>
        </section>
      </>}
      {sel && <FineDrawer id={sel} onClose={() => setSel(null)} onChanged={load} />}
      {rates && <RatesEditor onClose={() => setRates(false)} />}
    </>
  )
}

function Photo({ id, alt }: { id: string; alt: string }) {
  const [u, setU] = useState('')
  useEffect(() => { setU(''); if (id) photoUrl(id).then(setU).catch(() => {}) }, [id])
  return u ? <a href={u} target="_blank" rel="noopener" title="Open full size"><img className="fph" src={u} alt={alt} /></a> : <div className="fph none"><Icon n="spinner" size={16} /></div>
}

function FineDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [f, setF] = useState<Detail | null>(null)
  const [geo, setGeo] = useState<Ulb | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { setF(null); setNote(''); setErr(''); api<Detail>(`/api/admin/fines/${id}`).then(setF).catch(e => setErr((e as Error).message)) }, [id])
  useEffect(() => {
    if (!f) return
    api<{ code: string; name: string; district: string; bbox: Ulb['bb']; polygons: Ulb['g'] }>(`/api/geo/ulb/${f.ulb_code}`).then(g => setGeo({ c: g.code, n: g.name, d: g.district, g: g.polygons, bb: g.bbox })).catch(() => {})
  }, [f?.ulb_code])
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [onClose])

  async function review(action: 'approve' | 'reject' | 'reopen') {
    if (action === 'reject' && note.trim().length < 5) return setErr('Write the reason for rejecting (the marshal sees it).')
    if (action === 'approve' && f!.flags.length && !(await ask({ title: 'Approve a flagged fine?', body: <>Checks raised: <b>{f!.flags.map(x => x.text).join('; ')}</b>. Approve only if the photos prove the fine.</>, ok: 'Approve', tone: 'warn' }))) return
    setBusy(true)
    try { setF(await api<Detail>(`/api/admin/fines/${id}/review`, { action, note })); setNote(''); setErr(''); onChanged() }
    catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }

  const st = f ? FST[f.status] : null
  const near = f?.track.length ? Math.min(...f.track.map(p => Math.hypot((p.lat - f.lat) * 110540, (p.lng - f.lng) * 111320 * Math.cos((f.lat * Math.PI) / 180)))) : null
  return (
    <aside className="drawer" role="dialog" aria-label="Fine details">
      <div className="dr-h">
        <div><h2>{f ? `${rs(f.amount)} · ${f.offence_name}` : 'Fine'}</h2>{f && <div className="note">{f.ulb_name} · {new Date(f.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} {hhmm(f.taken_at)}</div>}</div>
        <button className="iconbtn" onClick={onClose} aria-label="Close"><Icon n="close" /></button>
      </div>
      {!f ? <p className="note pad">{err || <><Icon n="spinner" size={16} /> Loading…</>}</p> : <>
        <div className="dr-status"><span className={'gs ' + st!.cls}>{st!.sym} {st!.label}</span>{f.reviewed_at && <span className="note small">by {f.audit.at(-1)?.user_name || f.reviewed_by} · {hhmm(f.reviewed_at)}{f.review_note ? ` · “${f.review_note}”` : ''}</span>}</div>

        <div className="fphotos">
          <figure><Photo id={f.evidence_photo_id} alt="Violation photo" /><figcaption>Violation photo</figcaption></figure>
          <figure>{f.receipt_photo_id ? <Photo id={f.receipt_photo_id} alt="Receipt photo" /> : <div className="fph none note">No receipt: amount ₹0</div>}<figcaption>Receipt</figcaption></figure>
        </div>

        <h3 className="dr-sec">Automatic checks</h3>
        <ul className="checks">
          <li className="good">✓ Photo{f.receipt_photo_id ? 's' : ''} taken in the app, GPS ±{Math.round(f.acc)} m, never uploaded before · during duty</li>
          {f.receipt_no && <li className="good">✓ Receipt no. unique in the ULB</li>}
          {f.flags.length ? f.flags.map(x => <li key={x.code} className="warnc">⚑ {x.text}</li>) : <li className="good">✓ On route, inside the ULB, uploaded on time</li>}
          {near != null && <li className="note">Nearest route point: {fmtD(near)}</li>}
        </ul>

        <UlbMap ulb={geo} height="240px" track={f.track.map(p => [p.lat, p.lng])} spots={[{ id: f.id, lat: f.lat, lng: f.lng, bad: true }]} focus={{ lat: f.lat, lng: f.lng }} />

        <h3 className="dr-sec">Details</h3>
        <dl className="facts">
          <dt>Offender</dt><dd>{f.offender_name} <span className="note">· {f.offender_type}</span></dd>
          <dt>Mobile</dt><dd>{f.offender_mobile ? <a href={`tel:${f.offender_mobile}`}>{f.offender_mobile}</a> : <span className="note">not given</span>}</dd>
          <dt>Place</dt><dd>{f.place || '—'} <span className="note">· {f.lat.toFixed(6)}, {f.lng.toFixed(6)} · {f.inside ? 'inside ULB' : `outside ULB (${fmtD(f.edge_m)})`}</span></dd>
          <dt>Payment</dt><dd>{f.receipt_no ? <>{PAYMENT[f.payment_mode]} · receipt <b>{f.receipt_no}</b></> : 'No charge (₹0)'}</dd>
          <dt>Seized</dt><dd>{f.plastic_kg ? `${f.plastic_kg} kg` : '—'}</dd>
          <dt>Marshal</dt><dd>{f.marshal_name}{f.marshal_mobile ? <> · <a href={`tel:${f.marshal_mobile}`}>{f.marshal_mobile}</a></> : null}</dd>
          <dt>Photo time</dt><dd>{new Date(f.taken_at).toLocaleString('en-IN')} <span className="note">· uploaded {new Date(f.received_at).toLocaleString('en-IN')}</span></dd>
          {f.remark && <><dt>Remark</dt><dd>{f.remark}</dd></>}
        </dl>

        {f.earlier.length > 0 && <>
          <h3 className="dr-sec">Same offender earlier <span className="note">{f.earlier.length}</span></h3>
          <table className="mini"><tbody>{f.earlier.map(e => <tr key={e.id}><td>{new Date(e.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td><td>{e.offence_name}</td><td>{rs(e.amount)}</td><td className={'gs ' + FST[e.status].cls}>{FST[e.status].sym} {FST[e.status].label}</td></tr>)}</tbody></table>
        </>}

        <h3 className="dr-sec">Decision</h3>
        <textarea rows={2} value={note} onChange={e => { setNote(e.target.value); setErr('') }} placeholder={f.status === 'pending' ? 'Note (required to reject), e.g. receipt photo does not match' : 'Note'} maxLength={500} aria-label="Review note" />
        {err && <p className="errbox">{err}</p>}
        <div className="dlg-btns">
          {f.status === 'pending' ? <>
            <button className="btn danger" disabled={busy} onClick={() => review('reject')}>✕ Reject</button>
            <button className="btn primary" disabled={busy} onClick={() => review('approve')}>✓ Approve</button>
          </> : <button className="btn" disabled={busy} onClick={() => review('reopen')}>Reopen for review</button>}
        </div>

        <h3 className="dr-sec">History</h3>
        <ul className="audit">{f.audit.map((a, i) => <li key={i}><b>{a.action}</b> · {a.user_name || '—'} · {new Date(a.t).toLocaleString('en-IN')}{a.note ? ` · “${a.note}”` : ''}</li>)}</ul>
      </>}
    </aside>
  )
}

function RatesEditor({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<(FineRate & { _new?: boolean })[] | null>(null)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => { api<FineRate[]>('/api/admin/fine-rates').then(setRows).catch(e => setErr((e as Error).message)) }, [])
  const upd = (i: number, p: Partial<FineRate>) => { setRows(r => r!.map((x, j) => (j === i ? { ...x, ...p } : x))); setSaved(false) }
  async function save() {
    try {
      setRows(await api<FineRate[]>('/api/admin/fine-rates', rows!.map(r => ({ code: r.code, name: r.name, active: !!r.active })), 'PUT'))
      setErr(''); setSaved(true)
    } catch (e) { setErr((e as Error).message) }
  }
  return (
    <div className="dlg-back" onClick={onClose}>
      <div className="dlg wide" role="dialog" aria-label="Offence list" onClick={e => e.stopPropagation()}>
        <h2>Offence list</h2>
        <p className="dlg-body">Marshals choose one of these offences. There is no amount limit: the marshal enters any amount from ₹0.</p>
        {!rows ? <p className="note">{err || 'Loading…'}</p> : <div className="tablewrap"><table className="ut rates">
          <thead><tr><th>Offence</th><th>In use</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.code}>
            <td><input value={r.name} onChange={e => upd(i, { name: e.target.value })} aria-label="Offence name" /></td>
            <td><input type="checkbox" checked={!!r.active} onChange={e => upd(i, { active: e.target.checked ? 1 : 0 })} aria-label={`${r.name} active`} /></td>
          </tr>)}</tbody></table></div>}
        <button className="btn ghost sm" onClick={() => setRows(r => [...(r || []), { code: `offence_${Date.now().toString(36)}`, name: '', min: 100, max: 500, active: 1, _new: true }])}><Icon n="plus" size={16} /> Add offence</button>
        {err && <p className="errbox">{err}</p>}
        {saved && <p className="okbox"><Icon n="check" size={16} /> Saved. Marshals get the new list when they next open the app.</p>}
        <div className="dlg-btns"><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={!rows} onClick={save}>Save list</button></div>
      </div>
    </div>
  )
}
