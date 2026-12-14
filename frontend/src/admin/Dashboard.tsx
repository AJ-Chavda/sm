import { useEffect, useMemo, useState } from 'react'
import { api, clearSession, getSession } from '../lib/api'
import type { Ulb } from '../lib/types'
import { hhmm, rs } from '../lib/geo'
import { Icon } from '../ui/Icon'
import { StateMap } from './StateMap'
import { BarTrend, LineTrend, StatusBar } from './Charts'
import { UlbDrawer } from './UlbDrawer'
import { FinesAdmin } from './Fines'
import { STATUS, STATUS_ORDER, cellsSummary, type DayRow, type Kpis, type Status, type TrendDay } from './status'

const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)
const shift = (d: string, n: number) => new Date(new Date(d + 'T12:00:00Z').getTime() + n * 86400e3).toISOString().slice(0, 10)
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0)
type GeoRow = { code: string; name: string; district: string; zone: string; polygons: number[][][][] }

export default function Dashboard() {
  const me = getSession()!.user
  const [date, setDate] = useState(istToday())
  const [data, setData] = useState<{ kpis: Kpis; ulbs: DayRow[] } | null>(null)
  const [trend, setTrend] = useState<TrendDay[]>([])
  const [geo, setGeo] = useState<GeoRow[] | null>(null)
  const [zone, setZone] = useState('')
  const [district, setDistrict] = useState('')
  const [st, setSt] = useState<Status | ''>('')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 }>({ k: 'status', dir: 1 })
  const [err, setErr] = useState('')
  const [updated, setUpdated] = useState('')
  const [perDay, setPerDay] = useState({ g: 5, t: 2 })
  const [view, setView] = useState<'day' | 'fines'>(() => (location.hash === '#fines' ? 'fines' : 'day'))
  useEffect(() => { history.replaceState(null, '', view === 'fines' ? '#fines' : location.pathname) }, [view])
  useEffect(() => { const h = () => { if (location.hash === '#fines') { setSel(null); setView('fines') } }; addEventListener('hashchange', h); return () => removeEventListener('hashchange', h) }, [])
  useEffect(() => { api<{ gvps_per_day: number; toilets_per_day: number }>('/api/config').then(c => setPerDay({ g: c.gvps_per_day, t: c.toilets_per_day })).catch(() => {}) }, [])

  const load = () => api<{ kpis: Kpis; ulbs: DayRow[] }>(`/api/admin/day?date=${date}`)
    .then(d => { setData(d); setErr(''); setUpdated(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })) })
    .catch(e => setErr((e as Error).message))
  useEffect(() => { setData(null); load(); if (date !== istToday()) return; const id = setInterval(load, 60000); return () => clearInterval(id) }, [date])
  useEffect(() => { api<TrendDay[]>('/api/admin/trend?days=30').then(setTrend).catch(() => {}); api<GeoRow[]>('/api/geo/ulbs').then(setGeo).catch(() => {}) }, [])

  const zones = useMemo(() => [...new Set((data?.ulbs ?? []).map(r => r.zone))].sort(), [data])
  const districts = useMemo(() => [...new Set((data?.ulbs ?? []).filter(r => !zone || r.zone === zone).map(r => r.district))].sort(), [data, zone])
  const scoped = useMemo(() => (data?.ulbs ?? []).filter(r => (!zone || r.zone === zone) && (!district || r.district === district)), [data, zone, district])
  const rows = useMemo(() => {
    const k = q.trim().toLowerCase()
    const r = scoped.filter(x => (!st || x.status === st) && (!k || x.name.toLowerCase().includes(k) || x.district.toLowerCase().includes(k) || (x.marshal?.name || '').toLowerCase().includes(k)))
    const val = (x: DayRow): string | number => sort.k === 'status' ? STATUS_ORDER.indexOf(x.status) * 1000 - x.gvps_verified : sort.k === 'name' ? x.name : sort.k === 'start' ? x.duty?.start_at || 'z'
      : sort.k === 'gvps' ? x.gvps_verified * 10 + x.gvps_done : sort.k === 'toilets' ? x.toilets_verified * 10 + x.toilets_done
      : sort.k === 'ins' ? x.inspections.n : sort.k === 'fine' ? x.fines.amount : x.name
    return [...r].sort((a, b) => { const A = val(a), B = val(b); return (A < B ? -1 : A > B ? 1 : 0) * sort.dir })
  }, [scoped, st, q, sort])

  // totals for the filtered scope (zone/district), so the tiles follow the filters
  const k = useMemo(() => {
    const s = scoped, marshals = s.filter(r => r.marshal).length
    return {
      marshals, started: s.filter(r => r.duty).length, on_duty: s.filter(r => r.status === 'on_duty').length, completed: s.filter(r => r.status === 'completed').length,
      not_started: s.filter(r => r.status === 'not_started').length, required: marshals * perDay.g, verified: s.reduce((a, r) => a + r.gvps_verified, 0),
      done: s.reduce((a, r) => a + r.gvps_done, 0), garbage: s.reduce((a, r) => a + r.gvps_garbage, 0), ins: s.reduce((a, r) => a + r.inspections.n, 0),
      treq: s.filter(r => r.marshal).reduce((a, r) => a + (r.toilets.length || (r.duty ? 0 : perDay.t)), 0),
      tver: s.reduce((a, r) => a + r.toilets_verified, 0), tdone: s.reduce((a, r) => a + r.toilets_done, 0), tdirty: s.reduce((a, r) => a + r.toilets_dirty, 0),
      viol: s.reduce((a, r) => a + r.inspections.viol, 0), fine: s.reduce((a, r) => a + r.fines.amount, 0), kg: s.reduce((a, r) => a + r.inspections.plastic_kg, 0),
      fines: s.reduce((a, r) => a + r.fines.n, 0), fpend: s.reduce((a, r) => a + r.fines.pending, 0), fflag: s.reduce((a, r) => a + r.fines.flagged, 0),
      km: s.reduce((a, r) => a + (r.duty?.dist_m || 0), 0) / 1000, outside: s.filter(r => r.duty && !r.duty.start_inside).length,
    }
  }, [scoped, perDay])

  const selRow = data?.ulbs.find(r => r.code === sel)
  const selGeo: Ulb | null = useMemo(() => {
    const g = geo?.find(x => x.code === sel)
    if (!g) return null
    let a = 1e9, b = 1e9, c = -1e9, d = -1e9
    for (const p of g.polygons) for (const [x, y] of p[0]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y) }
    return { c: g.code, n: g.name, d: g.district, g: g.polygons, bb: [a, b, c, d] }
  }, [geo, sel])

  async function exportXlsx() {
    const r = await fetch(`/api/admin/export?date=${date}`, { headers: { Authorization: `Bearer ${getSession()!.token}` } })
    if (!r.ok) return setErr('Export failed')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await r.blob())
    a.download = `swachhta_marshal_${date}.xlsx`
    a.click()
  }
  const th = (key: string, label: string) => <th aria-sort={sort.k === key ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined}>
    <button onClick={() => setSort(s => ({ k: key, dir: s.k === key ? (-s.dir as 1 | -1) : 1 }))}>{label}{sort.k === key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>
  const isToday = date === istToday()

  return (
    <div className="dash">
      <header className="dash-top">
        <div className="dt-title"><div className="sm-brand">Swachhta Marshal</div><h1>State dashboard</h1></div>
        <div className="vtabs" role="tablist">
          <button role="tab" aria-selected={view === 'day'} className={view === 'day' ? 'on' : ''} onClick={() => setView('day')}>Daily status</button>
          <button role="tab" aria-selected={view === 'fines'} className={view === 'fines' ? 'on' : ''} onClick={() => setView('fines')}><Icon n="receipt" size={16} /> Fines</button>
        </div>
        {view === 'day' && <div className="datenav">
          <button className="iconbtn" onClick={() => setDate(shift(date, -1))} aria-label="Previous day"><Icon n="left" /></button>
          <input type="date" value={date} max={istToday()} onChange={e => e.target.value && setDate(e.target.value)} aria-label="Date" />
          <button className="iconbtn" disabled={isToday} onClick={() => setDate(shift(date, 1))} aria-label="Next day"><Icon n="right" /></button>
          {!isToday && <button className="btn ghost sm" onClick={() => setDate(istToday())}>Today</button>}
        </div>}
        <div className="dt-right">
          {view === 'day' && updated && <span className="note">{isToday ? `Live · updated ${updated}` : `Report for ${new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`}</span>}
          {view === 'day' && <button className="btn ghost sm" onClick={exportXlsx}><Icon n="download" size={16} /> Excel</button>}
          <button className="iconbtn" title={`Signed in as ${me.name}. Sign out`} onClick={() => { clearSession(); location.href = '/login' }}><Icon n="logout" /></button>
        </div>
      </header>

      {view === 'fines' ? <FinesAdmin /> : <>
      <div className="filters">
        <select value={zone} onChange={e => { setZone(e.target.value); setDistrict('') }} aria-label="Zone"><option value="">All zones</option>{zones.map(z => <option key={z}>{z}</option>)}</select>
        <select value={district} onChange={e => setDistrict(e.target.value)} aria-label="District"><option value="">All districts</option>{districts.map(z => <option key={z}>{z}</option>)}</select>
        <div className="fsearch"><Icon n="search" size={16} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="ULB, district or marshal" aria-label="Search" /></div>
      </div>

      {err && <p className="errbox">{err}</p>}
      {!data ? <p className="note pad"><Icon n="spinner" size={16} /> Loading…</p> : <>
        <section className="kpis">
          <div className="kpi hero">
            <span className="kl">GVP checks verified</span>
            <div className="kv"><b>{k.verified}</b><span>of {k.required} due</span></div>
            <div className="meter" role="meter" aria-valuenow={pct(k.verified, k.required)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct(k.verified, k.required)}%` }} /></div>
            <span className="note">{pct(k.verified, k.required)}% · {k.done - k.verified} done but photo too far/weak GPS</span>
          </div>
          <div className="kpi"><span className="kl">Marshals started duty</span><div className="kv"><b>{k.started}</b><span>of {k.marshals}</span></div><span className="note">{k.on_duty} on duty now · {k.completed} completed</span></div>
          <div className="kpi"><span className="kl">Not started</span><div className="kv"><b className={k.not_started ? 'bad' : ''}>{k.not_started}</b><span>marshals</span></div><span className="note">{k.outside ? `${k.outside} started outside their ULB` : 'Everyone started inside their ULB'}</span></div>
          <div className="kpi"><span className="kl">Garbage at GVPs</span><div className="kv"><b>{k.garbage}</b><span>of {k.done} checked</span></div><span className="note">Re-dumping or not cleared</span></div>
          <div className="kpi"><span className="kl">Toilet checks verified</span><div className="kv"><b>{k.tver}</b><span>of {k.treq} due</span></div><span className="note">{k.tdirty} found dirty / not usable</span></div>
          <div className="kpi"><span className="kl">Inspections</span><div className="kv"><b>{k.ins}</b><span>{k.viol} violations</span></div><span className="note">{k.km.toFixed(1)} km covered · {k.kg.toFixed(1)} kg plastic</span></div>
          <button className="kpi kbtn" onClick={() => setView('fines')}><span className="kl">Fines</span><div className="kv"><b>{rs(k.fine)}</b><span>{k.fines} fines</span></div>
            <span className="note">{k.fpend ? `${k.fpend} to review${k.fflag ? ` · ⚑ ${k.fflag} flagged` : ''}` : 'Nothing waiting for review'} →</span></button>
        </section>

        <section className="grid2">
          <div className="panel mapp">
            <div className="ph-h"><h2>ULBs {isToday ? 'today' : 'on this day'}</h2><span className="note">Click a ULB for details</span></div>
            <StatusBar parts={STATUS_ORDER.map(s => ({ key: s, ...STATUS[s], n: scoped.filter(r => r.status === s).length }))} />
            <StateMap geo={geo} rows={scoped} selected={sel} onSelect={setSel} />
          </div>
          <div className="panel">
            <div className="ph-h"><h2>Last 30 days</h2></div>
            <BarTrend data={trend} value={d => d.started} refLine={trend.at(-1)?.marshals} refLabel="marshals registered" title="Marshals who started duty" />
            <LineTrend data={trend} value={d => (d.gvps_required + d.toilets_required ? ((d.gvps_verified + d.toilets_verified) / (d.gvps_required + d.toilets_required)) * 100 : null)} title="GVP + toilet checks verified (% of due)" />
            <BarTrend data={trend} value={d => d.fine} title="Fines, not rejected (₹)" fmt={n => (n >= 1e5 ? `${(n / 1e5).toFixed(1)}L` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)))} color="#7a4fc4" />
          </div>
        </section>

        <section className="panel">
          <div className="ph-h"><h2>ULB-wise status <span className="note">{rows.length} of {scoped.length}</span></h2>
            <div className="stchips">{(['', ...STATUS_ORDER] as (Status | '')[]).map(s => <button key={s || 'all'} className={st === s ? 'on' : ''} onClick={() => setSt(s)}>{s ? `${STATUS[s].icon} ${STATUS[s].label}` : 'All'}</button>)}</div></div>
          <div className="tablewrap"><table className="ut">
            <thead><tr>{th('name', 'ULB')}{th('status', 'Status')}<th>Marshal</th>{th('start', 'Start')}<th>Stop</th><th>Km</th>{th('gvps', `GVPs (${perDay.g})`)}{th('toilets', `Toilets (${perDay.t})`)}{th('ins', 'Inspections')}{th('fine', 'Fines')}</tr></thead>
            <tbody>{rows.map(r => { const S = STATUS[r.status]; return (
              <tr key={r.code} className={sel === r.code ? 'sel' : ''} onClick={() => setSel(r.code)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setSel(r.code)}>
                <td><b>{r.name}</b><div className="note">{r.district}</div></td>
                <td><span className="spill" style={{ background: S.col, color: S.ink }}>{S.icon} {S.label}</span></td>
                <td>{r.marshal ? r.marshal.name : <span className="note">—</span>}</td>
                <td>{r.duty ? <>{hhmm(r.duty.start_at)}{!r.duty.start_inside && <div className="bad small">outside ULB</div>}</> : '—'}</td>
                <td>{r.duty?.stop_at ? hhmm(r.duty.stop_at) : r.duty ? <span className="note">on duty</span> : '—'}</td>
                <td>{r.duty ? (r.duty.dist_m / 1000).toFixed(1) : '—'}</td>
                <td><Cells cs={r.gvps} done={r.gvps_verified} /></td>
                <td>{r.toilets.length ? <Cells cs={r.toilets} done={r.toilets_verified} /> : <span className="note">—</span>}</td>
                <td>{r.inspections.n ? <>{r.inspections.n}{r.inspections.viol ? <span className="note"> · {r.inspections.viol} viol.</span> : null}</> : '—'}</td>
                <td>{r.fines.n ? <>{rs(r.fines.amount)}<div className="note small">{r.fines.n} fine{r.fines.n > 1 ? 's' : ''}{r.fines.flagged ? <span className="warnc"> · ⚑ {r.fines.flagged}</span> : null}</div></> : '—'}</td>
              </tr>) })}</tbody>
          </table>{!rows.length && <p className="note pad">No ULB matches these filters.</p>}</div>
        </section>
      </>}
      {sel && <UlbDrawer code={sel} date={date} row={selRow} geo={selGeo} onClose={() => setSel(null)} />}
      </>}
    </div>
  )
}

/** One symbol per check (✓ verified, ! garbage/dirty, ? not verified, ○ pending) + the verified count. */
function Cells({ cs, done }: { cs: DayRow['gvps']; done: number }) {
  if (!cs.length) return <span className="note">—</span>
  return <span className="cells" title={cellsSummary(cs).map(c => `${c.label}: ${c.text}`).join('\n')}>
    <b>{done}/{cs.length}</b> {cellsSummary(cs).map((c, i) => <i key={i} className={'gs ' + c.cls}>{c.sym}</i>)}
  </span>
}
