import { useEffect, useMemo, useRef, useState } from 'react'
import { api, apiForm, ApiError, clearSession, getSession, photoUrl } from '../lib/api'
import { isToilet, PAYMENT, TOILET_TYPE, type Assignment, type CheckStatus, type Duty, type Fine, type FineRate, type Inspection, type Places, type Today, type Ulb } from '../lib/types'
import { bearing, compass, edgeDist, fmtD, fmtDur, hav, hhmm, inside, rs } from '../lib/geo'
import { enqueue, onQueue, pending } from '../lib/queue'
import { stampPhoto } from '../lib/stamp'
import { cachedPlace, plusCode, reversePlace, satelliteAround } from '../lib/place'
import { Camera, type Fix, type Shot } from './Camera'
import { OBJECTIVES, VIOLATIONS, sskFigures, statusText } from './objectives'
import { UlbMap, type Target } from '../ui/UlbMap'
import { Icon } from '../ui/Icon'
import { ask } from '../ui/Dialog'

type Local<T> = T & { _pending?: boolean }
type Tab = 'today' | 'fines' | 'history'
interface Rates { rates: FineRate[]; payment_modes: Record<string, string>; offender_types: string[] }
type CamFor = { purpose: 'check'; a: Assignment } | { purpose: 'insp' } | { purpose: 'fine-ev' } | { purpose: 'fine-rc' }

const isNetErr = (e: unknown) => !(e instanceof ApiError)
const gmaps = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
const withTimeout = <T,>(p: Promise<T>, ms: number, fb: T) => Promise.race([p, new Promise<T>(r => setTimeout(() => r(fb), ms))])
const cached = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
const keep = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* storage full: not critical */ } }
const RESULT: Record<CheckStatus, string> = { cleaned: 'Cleaned / no garbage', garbage: 'Garbage present', clean: 'Clean & usable', dirty: 'Dirty / not usable' }
const isBad = (s: CheckStatus | null) => s === 'garbage' || s === 'dirty'

export default function MarshalApp() {
  const session = getSession()!
  const [today, setToday] = useState<Today | null>(null)
  const [err, setErr] = useState('')
  const [ulb, setUlb] = useState<Ulb | null>(null)
  const [places, setPlaces] = useState<Places | null>(() => cached('smPlaces'))
  const [rates, setRates] = useState<Rates | null>(() => cached('smRates'))
  const [fines, setFines] = useState<Local<Fine>[]>([])
  const [fix, setFix] = useState<Fix | null>(null)
  const [tab, setTab] = useState<Tab>('today')
  const [cam, setCam] = useState<CamFor | null>(null)
  const [checkShot, setCheckShot] = useState<{ a: Assignment; shot: Shot } | null>(null)
  const [insp, setInsp] = useState<{ open: boolean; shot?: Shot }>({ open: false })
  const [fine, setFine] = useState<{ open: boolean; ev?: Shot; rc?: Shot; key: number }>({ open: false, key: 0 })
  const [focus, setFocus] = useState<{ lat: number; lng: number } | null>(null)
  const [queued, setQueued] = useState(0)
  const [toast, setToast] = useState('')
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(t => (t === m ? '' : t)), 3500) }

  // ---- load today + boundary + map data + fines
  const load = async () => {
    try {
      const t = await api<Today>('/api/sm/today')
      setToday(prev => (prev ? mergePending(prev, t) : t))
      setErr('')
      if (!ulb || ulb.c !== t.ulb.code) {
        const g = await api<{ code: string; name: string; district: string; bbox: Ulb['bb']; polygons: Ulb['g'] }>(`/api/geo/ulb/${t.ulb.code}`)
        const u: Ulb = { c: g.code, n: g.name, d: g.district, g: g.polygons, bb: g.bbox }
        setUlb(u)
        keep('smUlb', u)
      }
      keep('smToday', t)
      api<Places>(`/api/places/${t.ulb.code}`).then(p => { setPlaces(p); keep('smPlaces', p) }).catch(() => {})
      api<Rates>('/api/sm/fine-rates').then(r => { setRates(r); keep('smRates', r) }).catch(() => {})
      loadFines()
    } catch (e) {
      if (isNetErr(e)) { // offline: use what we had
        const t = cached<Today>('smToday'), u = cached<Ulb>('smUlb')
        if (t && !today) setToday(t)
        if (u && !ulb) setUlb(u)
        if (!t) setErr('No internet. Connect once to load today\'s checks.')
      } else setErr((e as Error).message)
    }
  }
  const loadFines = () => api<Fine[]>('/api/sm/fines').then(f => setFines(prev => [...prev.filter(x => x._pending && !f.some(y => y.client_id === x.client_id)), ...f])).catch(() => {})
  useEffect(() => {
    load(); pending().then(j => setQueued(j.length))
    const off = onQueue(setQueued)
    const refused = (e: Event) => {
      const { label, msg } = (e as CustomEvent<{ label: string; msg: string }>).detail
      ask({ title: `Not accepted: ${label}`, body: msg, ok: 'OK', cancel: null, tone: 'danger' })
      load()
    }
    addEventListener('sm:refused', refused)
    return () => { off(); removeEventListener('sm:refused', refused) }
  }, [])

  // ---- live GPS
  useEffect(() => {
    if (!navigator.geolocation) return
    const id = navigator.geolocation.watchPosition(p => setFix({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      e => { if (e.code === e.PERMISSION_DENIED) say('Location is off. Allow location for this app.') }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [])

  const duty = today?.duty ?? null
  const onDuty = !!duty && !duty.stop_at
  const outside = useMemo(() => {
    if (!ulb || !fix || inside(ulb, fix.lat, fix.lng)) return null
    const d = edgeDist(ulb, fix.lat, fix.lng)
    return d > Math.max(15, Math.min(fix.acc, 40)) ? { d, ulb: ulb.n } : null
  }, [ulb, fix])

  // ---- boundary alert while on duty
  const wasOut = useRef(false)
  useEffect(() => {
    if (!onDuty) return
    if (outside && !wasOut.current) { navigator.vibrate?.([400, 150, 400]); say(`You left the ${outside.ulb} limit`) }
    wasOut.current = !!outside
  }, [outside, onDuty])

  // ---- route recording while on duty (sent every 30 s; queued when offline)
  const trackKey = today ? `smTrack:${today.date}` : ''
  const [route, setRoute] = useState<[number, number][]>([])
  const buf = useRef<{ lat: number; lng: number; acc: number; t: string }[]>([])
  useEffect(() => { if (trackKey) setRoute(JSON.parse(localStorage.getItem(trackKey) || '[]')) }, [trackKey])
  useEffect(() => {
    if (!onDuty || !fix || fix.acc > 60) return
    const last = route[route.length - 1]
    if (last && hav(last[0], last[1], fix.lat, fix.lng) < 8) return
    const next = [...route, [fix.lat, fix.lng] as [number, number]]
    setRoute(next)
    localStorage.setItem(trackKey, JSON.stringify(next))
    buf.current.push({ lat: fix.lat, lng: fix.lng, acc: fix.acc, t: new Date().toISOString() })
  }, [fix, onDuty])
  useEffect(() => {
    if (!onDuty) return
    const id = setInterval(() => {
      if (!buf.current.length) return
      const points = buf.current.splice(0)
      enqueue({ url: '/api/sm/track', kind: 'json', json: { points }, label: 'route' })
    }, 30000)
    return () => clearInterval(id)
  }, [onDuty])
  const routeKm = route.reduce((s, p, i) => (i ? s + hav(route[i - 1][0], route[i - 1][1], p[0], p[1]) : 0), 0)
  const flushTrack = async () => { if (buf.current.length) await enqueue({ url: '/api/sm/track', kind: 'json', json: { points: buf.current.splice(0) }, label: 'route' }) }

  // ---- duty start / stop
  async function startDuty() {
    if (!fix) return say('Waiting for GPS…')
    if (outside && !(await ask({ title: `You are outside ${outside.ulb}`, body: <>You are {fmtD(outside.d)} outside the ULB limit. Start anyway? The start place is recorded.</>, ok: 'Start duty', tone: 'warn' }))) return
    const body = { lat: fix.lat, lng: fix.lng, acc: Math.round(fix.acc) }
    try { const d = await api<Duty>('/api/sm/duty/start', body); setToday(t => t && { ...t, duty: d }) }
    catch (e) {
      if (!isNetErr(e)) return say((e as Error).message)
      await enqueue({ url: '/api/sm/duty/start', kind: 'json', json: body, label: 'start duty' })
      setToday(t => t && { ...t, duty: { id: 0, date: t.date, start_at: new Date().toISOString(), start_inside: outside ? 0 : 1, stop_at: null, dist_m: 0 } })
    }
    navigator.vibrate?.(60)
  }
  async function stopDuty() {
    if (!fix || !today) return say('Waiting for GPS…')
    const left = today.assignments.filter(a => !a.status).length
    const ok = await ask({
      title: 'Stop duty for today?',
      body: left ? <><b>{left} of today's {today.assignments.length} checks {left > 1 ? 'are' : 'is'} not done.</b> After stopping you cannot add photos or fines for today.</> : 'All checks are done. After stopping you cannot add more records today.',
      ok: 'Stop duty', tone: left ? 'danger' : 'normal',
    })
    if (!ok) return
    await flushTrack()
    const body = { lat: fix.lat, lng: fix.lng, acc: Math.round(fix.acc) }
    try { const d = await api<Duty>('/api/sm/duty/stop', body); setToday(t => t && { ...t, duty: d }) }
    catch (e) {
      if (!isNetErr(e)) return say((e as Error).message)
      await enqueue({ url: '/api/sm/duty/stop', kind: 'json', json: body, label: 'stop duty' })
      setToday(t => t && t.duty && { ...t, duty: { ...t.duty, stop_at: new Date().toISOString() } })
    }
  }

  // ---- stamping (works offline: Plus Code + ULB name when there is no address)
  async function stamp(shot: Shot, tag: string, note: string, near: string) {
    const { at, t } = shot
    const [pl, sat] = await Promise.all([withTimeout(reversePlace(at.lat, at.lng), 2000, cachedPlace(at.lat, at.lng)), withTimeout(satelliteAround(at.lat, at.lng), 2000, null)])
    const ins = inside(ulb!, at.lat, at.lng)
    const title = `${pl?.locality || ulb!.n}, ${pl?.state || 'Gujarat'}, India`
    const address = `${plusCode(at.lat, at.lng)}, ${pl ? pl.line : `${ulb!.n}, ${ulb!.d} district, Gujarat, India`}`
    const { blob } = await stampPhoto(shot.frame, shot.frame.width, shot.frame.height, {
      title, address, lat: at.lat, lng: at.lng, acc: at.acc, t, visitUlb: ulb!, inside: ins, edge: edgeDist(ulb!, at.lat, at.lng), near, tag, remark: note, track: route, sat,
    })
    return blob
  }

  async function saveCheck(a: Assignment, shot: Shot, status: CheckStatus, remark: string, checks: string[]) {
    const d = hav(shot.at.lat, shot.at.lng, a.lat, a.lng)
    const blob = await stamp(shot, `${a.label} · ${RESULT[status]}`, remark || (checks.length ? `OK: ${checks.join(', ')}` : ''), `${a.label} (${Math.round(d)} m)`)
    const verified = d <= today!.rules.gvp_radius_m && shot.at.acc <= today!.rules.need_acc_m ? 1 : 0
    setToday(t => t && { ...t, assignments: t.assignments.map(x => (x.id === a.id ? { ...x, status, remark, checks, dist_m: d, verified, done_at: new Date().toISOString(), _pending: true } as Local<Assignment> : x)) })
    setCheckShot(null)
    await flushTrack() // the route up to this photo goes first
    const r = await enqueue({ url: `/api/sm/assignments/${a.id}`, kind: 'form', blob, label: a.label,
      fields: { status, remark, checks: JSON.stringify(checks), lat: String(shot.at.lat), lng: String(shot.at.lng), acc: String(Math.round(shot.at.acc)), taken_at: shot.t.toISOString() } })
    if (!r.refused) say(r.failed ? 'Saved on phone. Will upload when online.' : 'Photo uploaded')
    if (!r.failed) load()
  }

  async function saveInspection(f: InspForm, shot?: Shot) {
    const at = shot?.at || fix!
    const blob = shot ? await stamp(shot, `${OBJECTIVES[f.objective].n} · ${statusText(f.objective, f.status)}`, f.remark, f.place) : undefined
    const local: Local<Inspection> = { id: 'local-' + Date.now(), t: new Date().toISOString(), objective: f.objective, place: f.place, status: f.status as Inspection['status'],
      violations: f.violations, fine: 0, receipt: '', plastic_kg: +f.plastic || 0, remark: f.remark, photo_id: null, inside: ulb && inside(ulb, at.lat, at.lng) ? 1 : 0, _pending: true }
    setToday(t => t && { ...t, inspections: [...t.inspections, local] })
    setInsp({ open: false })
    const r = await enqueue({ url: '/api/sm/inspections', kind: 'form', blob, label: OBJECTIVES[f.objective].n,
      fields: { objective: f.objective, status: f.status, place: f.place, violations: JSON.stringify(f.violations), plastic_kg: String(+f.plastic || 0),
        remark: f.remark, lat: String(at.lat), lng: String(at.lng), acc: String(Math.round(at.acc)) } })
    if (!r.refused) say(r.failed ? 'Saved on phone. Will upload when online.' : 'Inspection uploaded')
    if (!r.failed) load()
  }

  /** Online: sent at once so a refusal (duplicate receipt, wrong amount …) can be fixed in the form. Offline: queued. */
  async function saveFine(f: FineForm, ev: Shot, rc?: Shot): Promise<string | null> {
    const rate = rates!.rates.find(r => r.code === f.offence)!
    const amount = Math.round(+f.amount || 0), kg = Math.round((+f.kg || 0) * 100) / 100
    const receipt = amount > 0 ? f.receipt.trim().toUpperCase() : ''
    const what = `${rs(amount)}${kg ? ` · ${kg} kg seized` : ''}`
    const [evBlob, rcBlob] = await Promise.all([
      stamp(ev, `Fine · ${rate.name} · ${what}`, `${f.name.trim()}${f.place ? ` · ${f.place}` : ''}${receipt ? ` · Receipt ${receipt}` : ''}`, f.place),
      amount > 0 && rc ? stamp(rc, `Fine receipt · ${receipt}`, `${rs(amount)} · Cash · ${f.name.trim()}`, f.place) : Promise.resolve(null),
    ])
    const fields: Record<string, string> = {
      client_id: f.client_id, offence_code: f.offence, amount: String(amount), plastic_kg: String(kg), offender_name: f.name.trim(), offender_mobile: f.mobile, offender_type: f.type,
      place: f.place.trim(), payment_mode: 'cash', receipt_no: receipt, remark: f.remark.trim(),
      lat: String(ev.at.lat), lng: String(ev.at.lng), acc: String(Math.round(ev.at.acc)), taken_at: ev.t.toISOString(), device_now: new Date().toISOString(),
    }
    await flushTrack()
    const form = new FormData()
    Object.entries(fields).forEach(([k, v]) => form.append(k, v))
    form.append('evidence', evBlob, 'evidence.jpg')
    if (rcBlob) form.append('receipt', rcBlob, 'receipt.jpg')
    try {
      const saved = await apiForm<Fine>('/api/sm/fines', form)
      setFines(x => [saved, ...x.filter(y => y.client_id !== saved.client_id)])
      say(saved.flags.length ? 'Fine saved · marked for state office review' : 'Fine saved')
    } catch (e) {
      if (!isNetErr(e)) return (e as Error).message
      await enqueue({ url: '/api/sm/fines', kind: 'form', fields, blobs: rcBlob ? { evidence: evBlob, receipt: rcBlob } : { evidence: evBlob }, label: `Fine ${receipt || rate.name}` })
      const local: Local<Fine> = { id: 'local-' + f.client_id, client_id: f.client_id, user_id: session.user.id, ulb_code: today!.ulb.code, date: today!.date, taken_at: ev.t.toISOString(),
        received_at: '', lat: ev.at.lat, lng: ev.at.lng, acc: ev.at.acc, inside: 1, edge_m: 0, offence_code: f.offence, offence_name: rate.name, amount, offender_name: f.name.trim(),
        offender_mobile: f.mobile, offender_type: f.type, place: f.place, payment_mode: 'cash', receipt_no: receipt, evidence_photo_id: '', receipt_photo_id: null, plastic_kg: kg, remark: f.remark,
        flags: [], status: 'pending', reviewed_by: null, reviewed_at: null, review_note: null, _pending: true }
      setFines(x => [local, ...x])
      say('No internet. Fine saved on phone; it uploads by itself.')
    }
    setFine(s => ({ open: false, key: s.key + 1 }))
    return null
  }

  // ---------------------------------------------------------------- render
  if (err && !today) return <div className="sm-empty"><Icon n="warn" size={32} /><h2>Could not open today's duty</h2><p>{err}</p><button className="btn primary" onClick={load}>Try again</button></div>
  if (!today) return <div className="sm-empty"><Icon n="spinner" size={28} /><p>Loading today's duty…</p></div>

  const as = today.assignments as Local<Assignment>[]
  const gv = as.filter(a => !isToilet(a)), tl = as.filter(isToilet)
  const gDone = gv.filter(a => a.status).length, tDone = tl.filter(a => a.status).length
  const targets: Target[] = [...gv.map((a, i) => ({ a, text: String(i + 1) })), ...tl.map((a, i) => ({ a, text: `T${i + 1}` }))].map(({ a, text }) => ({
    id: a.id, lat: a.lat, lng: a.lng, label: a.label, text, toilet: isToilet(a), state: !a.status ? 'todo' : isBad(a.status) ? 'garbage' : a.verified ? 'done' : 'unverified',
  }))
  const liveFines = fines.filter(f => f.status !== 'rejected')
  const fig = sskFigures(today.inspections, gDone, liveFines.reduce((s, f) => s + f.amount, 0))
  fig.kg = Math.round((fig.kg + liveFines.reduce((s, f) => s + (f.plastic_kg || 0), 0)) * 10) / 10
  const openFine = () => { if (!onDuty) return say('Start duty first'); if (!rates) return say('Fine list not loaded yet. Connect to internet once.'); setFine(s => ({ open: true, key: s.key })) }
  const goTo = (a: Assignment) => { setFocus({ lat: a.lat, lng: a.lng }); document.querySelector('.sm-main .mapbox')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }

  return (
    <div className="sm">
      <header className="sm-top">
        <div className="sm-brand">Swachhta Marshal</div>
        <h1>{today.ulb.name}</h1>
        <div className="sm-sub">{session.user.name} · {new Date(today.date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}</div>
        <div className={'sm-sync' + (queued ? ' wait' : '')} title={queued ? `${queued} waiting to upload` : 'All uploaded'}>
          <Icon n={navigator.onLine ? 'cloud' : 'cloudoff'} size={16} />{queued ? `${queued} to upload` : 'Synced'}
        </div>
        <button className="sm-out" title="Sign out / change ULB" onClick={async () => {
          if (queued) { await ask({ title: 'Wait for upload', body: `${queued} item(s) are still waiting to upload. Connect to the internet and wait till it shows Synced, then sign out.`, cancel: null }); return }
          if (await ask({ title: 'Sign out?', body: 'You can sign in again with any ULB.', ok: 'Sign out' })) { clearSession(); location.href = '/login' }
        }}><Icon n="logout" size={16} /></button>
      </header>

      {outside && onDuty && <div className="sm-alert" role="alert"><Icon n="warn" size={18} /> You are outside the {outside.ulb} limit · {fmtD(outside.d)}</div>}

      {tab === 'today' && (
        <main className="sm-main">
          <DutyCard duty={duty} fix={fix} routeKm={routeKm} g={[gDone, gv.length]} t={[tDone, tl.length]} onStart={startDuty} onStop={stopDuty} />

          <UlbMap ulb={ulb} places={places} targets={targets} track={route} me={fix} height="62vh" focus={focus}
            onTarget={id => document.getElementById(`chk-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
          {places && <p className="note small src">
            GVPs & high footfall: {srcText(places.gvps.source)}{places.gvps.error ? ' (portal not reachable, showing last copy)' : ''} · Toilets: state toilet list
          </p>}

          <section className="sm-sec">
            <div className="sm-h"><h2>Today's GVPs</h2><span className="count">{gDone}/{gv.length} done</span></div>
            <p className="note">{gv.length} GVPs picked at random for {today.ulb.name} today. Stand within {today.rules.gvp_radius_m} m and take a photo.</p>
            {gv.map((a, i) => <CheckCard key={a.id} a={a} n={String(i + 1)} fix={fix} onDuty={onDuty} radius={today.rules.gvp_radius_m}
              onPhoto={() => setCam({ purpose: 'check', a })} onMap={() => goTo(a)} />)}
          </section>

          <section className="sm-sec">
            <div className="sm-h"><h2>Today's toilets</h2><span className="count">{tDone}/{tl.length} done</span></div>
            {!tl.length ? <p className="note">No public toilet of {today.ulb.name} is on the state toilet list, so none is given today.</p>
              : <p className="note">Check cleanliness, water and lights. Photo within {today.rules.gvp_radius_m} m.</p>}
            {tl.map((a, i) => <CheckCard key={a.id} a={a} n={`T${i + 1}`} fix={fix} onDuty={onDuty} radius={today.rules.gvp_radius_m}
              onPhoto={() => setCam({ purpose: 'check', a })} onMap={() => goTo(a)} />)}
          </section>

          <section className="sm-sec">
            <div className="sm-h"><h2>Inspections</h2>{onDuty && <button className="btn sm" onClick={() => setInsp({ open: true })}><Icon n="plus" size={16} /> Add</button>}</div>
            {!today.inspections.length ? <p className="note">Door-to-door, visible cleanliness, SWM rules, legacy waste. {onDuty ? 'Tap Add to record one.' : 'Start duty to record.'}</p> : (
              <ul className="ilist">{(today.inspections as Local<Inspection>[]).slice().reverse().map(i => (
                <li key={i.id}>
                  <span className={'dot ' + (i.status === 'ok' ? 'g' : i.status === 'mixed' ? 'y' : 'r')} />
                  <div><b>{OBJECTIVES[i.objective]?.n}</b> <span className="note">· {i.place} · {hhmm(i.t)}</span>
                    <div className="small">{statusText(i.objective, i.status)}{i.violations.length ? ` · ${i.violations.join(', ')}` : ''}{i.plastic_kg ? ` · ${i.plastic_kg} kg plastic` : ''}</div>
                    {i.remark && <div className="small note">{i.remark}</div>}</div>
                  {i._pending && <span className="tag wait">uploading</span>}
                </li>))}</ul>)}
          </section>

          <section className="sm-sec">
            <div className="sm-h"><h2>For SSK daily reporting</h2></div>
            <div className="figs">
              <div><b>{fig.props}</b><span>Properties inspected</span></div><div><b>{fig.kg}</b><span>Plastic seized (kg)</span></div>
              <div><b>{rs(fig.fine)}</b><span>Admin charge</span></div><div><b>{fig.gvph}</b><span>GVP / HFA inspected</span></div>
              <div><b>{fig.bwg}</b><span>BWG checked</span></div><div><b>{fig.viol}</b><span>Violations</span></div>
            </div>
            <button className="btn ghost sm" onClick={async () => {
              const txt = `${today.ulb.name} · ${today.date} · ${session.user.name}\nProperties inspected: ${fig.props}\nSingle-use plastic collected (kg): ${fig.kg}\nAdministrative charge (Rs): ${fig.fine}\nGVP / High footfall area inspected: ${fig.gvph}\nBWG compliance checked: ${fig.bwg}\nViolations found: ${fig.viol}`
              try { await navigator.clipboard.writeText(txt); say('Copied. Paste it in SSK.') } catch { say('Copy blocked on this phone') }
            }}><Icon n="clip" size={16} /> Copy figures</button>
          </section>
        </main>
      )}
      {tab === 'fines' && <FinesTab fines={fines} onDuty={onDuty} onNew={openFine} />}
      {tab === 'history' && <History />}

      <nav className="sm-nav">
        <button className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}><Icon n="pin" />Today</button>
        <button className={tab === 'fines' ? 'on' : ''} onClick={() => setTab('fines')}><Icon n="receipt" />Fine{liveFines.length ? ` (${liveFines.length})` : ''}</button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}><Icon n="history" />History</button>
      </nav>

      {cam && <Camera title={cam.purpose === 'check' ? cam.a.label : cam.purpose === 'insp' ? 'Inspection photo' : cam.purpose === 'fine-ev' ? 'Fine · photo of the violation' : 'Fine · photo of the receipt'}
        fix={fix} needAcc={today.rules.need_acc_m} outside={outside} onClose={() => setCam(null)}
        onShot={shot => {
          const c = cam
          setCam(null)
          if (c.purpose === 'check') setCheckShot({ a: c.a, shot })
          else if (c.purpose === 'insp') setInsp({ open: true, shot })
          else setFine(f => ({ ...f, [c.purpose === 'fine-ev' ? 'ev' : 'rc']: shot }))
        }} />}
      {checkShot && <CheckSheet a={checkShot.a} shot={checkShot.shot} radius={today.rules.gvp_radius_m} toiletChecks={today.rules.toilet_checks}
        onCancel={() => setCheckShot(null)} onSave={(s, r, c) => saveCheck(checkShot.a, checkShot.shot, s, r, c)} />}
      {insp.open && <InspSheet shot={insp.shot} onPhoto={() => setCam({ purpose: 'insp' })} onCancel={() => setInsp({ open: false })} onSave={(f, s) => saveInspection(f, s)}
        onFine={() => { setInsp({ open: false }); setTab('fines'); openFine() }} />}
      {fine.open && rates && <FineSheet key={fine.key} rates={rates} ev={fine.ev} rc={fine.rc} fix={fix} needAcc={today.rules.need_acc_m}
        onPhoto={k => setCam({ purpose: k === 'ev' ? 'fine-ev' : 'fine-rc' })}
        onCancel={async () => { if (await ask({ title: 'Discard this fine?', body: 'The photos and details on this form will be lost.', ok: 'Discard', tone: 'danger' })) setFine(s => ({ open: false, key: s.key + 1 })) }}
        onSave={saveFine} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

const srcText = (s: string) => (s === 'portal' ? 'live from portal' : s === 'portal-cache' ? 'portal (saved copy)' : 'SSK snapshot')

/** Keep records that are still waiting to upload when fresh data comes from the server. */
function mergePending(prev: Today, next: Today): Today {
  const pa = new Map((prev.assignments as Local<Assignment>[]).filter(a => a._pending).map(a => [a.id, a]))
  const assignments = next.assignments.map(a => (!a.status && pa.has(a.id) ? pa.get(a.id)! : a))
  const pi = (prev.inspections as Local<Inspection>[]).filter(i => i._pending && i.id.startsWith('local-'))
  // local-only inspections the server does not have yet stay visible until they upload
  const extra = pi.slice(Math.max(0, next.inspections.length - (prev.inspections.length - pi.length)))
  return { ...next, assignments, inspections: [...next.inspections, ...extra] }
}

function DutyCard({ duty, fix, routeKm, g, t, onStart, onStop }: {
  duty: Duty | null; fix: Fix | null; routeKm: number; g: [number, number]; t: [number, number]; onStart: () => void; onStop: () => void
}) {
  const [, tick] = useState(0)
  useEffect(() => { if (!duty || duty.stop_at) return; const id = setInterval(() => tick(x => x + 1), 30000); return () => clearInterval(id) }, [duty])
  if (!duty) return (
    <div className="duty off">
      <div><b>Duty not started</b><div className="small">{fix ? `GPS ready · ±${Math.round(fix.acc)} m` : 'Waiting for GPS…'} · today: {g[1]} GVPs + {t[1]} toilets</div></div>
      <button className="btn big go" disabled={!fix} onClick={onStart}><Icon n="play" /> Start duty</button>
    </div>
  )
  const end = duty.stop_at ? new Date(duty.stop_at).getTime() : Date.now()
  return (
    <div className={'duty ' + (duty.stop_at ? 'done' : 'on')}>
      <div className="duty-row">
        <div><b>{duty.stop_at ? 'Duty completed' : 'On duty'}</b><div className="small">Started {hhmm(duty.start_at)}{duty.stop_at ? ` · stopped ${hhmm(duty.stop_at)}` : ''}{duty.start_inside === 0 ? ' · started outside ULB' : ''}</div></div>
        {!duty.stop_at && <button className="btn stopb" onClick={onStop}><Icon n="stop" size={16} /> Stop</button>}
      </div>
      <div className="duty-stats four">
        <div><b>{fmtDur(end - new Date(duty.start_at).getTime())}</b><span>time</span></div>
        <div><b>{fmtD(Math.max(routeKm, duty.dist_m || 0))}</b><span>route</span></div>
        <div><b>{g[0]}/{g[1]}</b><span>GVPs</span></div>
        <div><b>{t[0]}/{t[1]}</b><span>toilets</span></div>
      </div>
    </div>
  )
}

function CheckCard({ a, n, fix, onDuty, radius, onPhoto, onMap }: { a: Local<Assignment>; n: string; fix: Fix | null; onDuty: boolean; radius: number; onPhoto: () => void; onMap: () => void }) {
  const d = fix ? hav(fix.lat, fix.lng, a.lat, a.lng) : null
  const b = fix ? bearing(fix.lat, fix.lng, a.lat, a.lng) : 0
  const [img, setImg] = useState('')
  useEffect(() => { if (a.photo_id) photoUrl(a.photo_id).then(setImg).catch(() => {}) }, [a.photo_id])
  const t = isToilet(a)
  const kind = t ? [TOILET_TYPE[a.info.type || ''] || 'Public toilet', a.info.ward && `Ward ${a.info.ward}`].filter(Boolean).join(' · ')
    : a.kind === 'gvp_pending' ? `Pending on portal${a.info.reported ? ` · reported ${a.info.reported}` : ''}` : a.kind === 'gvp_cleaned' ? 'Cleaned on portal · check for re-dumping' : 'Random check point (no GVP on record)'
  return (
    <div className={'gvp' + (t ? ' toilet' : '') + (isBad(a.status) ? ' isbad' : a.status ? ' isdone' : '')} id={`chk-${a.id}`}>
      <div className="gvp-n">{a.status ? <Icon n={isBad(a.status) ? 'warn' : 'check'} size={18} /> : n}</div>
      <div className="gvp-body">
        <b>{a.label}</b>
        {t && a.info.address && <div className="small">{a.info.address}</div>}
        {!t && a.info.name && <div className="small">{a.info.name}</div>}
        <div className="small note">{kind}</div>
        {a.status ? (
          <div className="small">
            <span className={isBad(a.status) ? 'bad' : 'good'}>{RESULT[a.status]}</span>
            {' · '}{a.verified ? <span className="good">verified ({Math.round(a.dist_m ?? 0)} m)</span> : <span className="bad">not verified: photo {fmtD(a.dist_m ?? 0)} away</span>}
            {a._pending && <span className="tag wait">uploading</span>}
            {t && a.checks.length > 0 && <div className="note">OK: {a.checks.join(', ')}</div>}
            {a.remark && <div className="note">{a.remark}</div>}
          </div>
        ) : d != null && (
          <div className="small"><span className="arr" style={{ transform: `rotate(${b}deg)` }}>↑</span> <b>{fmtD(d)}</b> {compass(b)}{d <= radius && <span className="good"> · you are here</span>}</div>
        )}
        <div className="gvp-acts">
          <button className="btn ghost sm" onClick={onMap}><Icon n="pin" size={16} /> Map</button>
          <a className="btn ghost sm" href={gmaps(a.lat, a.lng)} target="_blank" rel="noopener"><Icon n="nav" size={16} /> Navigate</a>
          {!a.status && <button className="btn sm primary" disabled={!onDuty} onClick={onPhoto}><Icon n="camera" size={16} /> {onDuty ? 'Take photo' : 'Start duty first'}</button>}
        </div>
      </div>
      {img && <img className="gvp-img" src={img} alt={`Photo of ${a.label}`} />}
    </div>
  )
}

function Preview({ shot, alt = 'Photo taken' }: { shot: Shot; alt?: string }) {
  const url = useMemo(() => { const c = document.createElement('canvas'), w = 640; c.width = w; c.height = Math.round((w * shot.frame.height) / shot.frame.width); c.getContext('2d')!.drawImage(shot.frame, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.75) }, [shot])
  return <img className="sheet-img" src={url} alt={alt} />
}

function CheckSheet({ a, shot, radius, toiletChecks, onCancel, onSave }: {
  a: Assignment; shot: Shot; radius: number; toiletChecks: string[]; onCancel: () => void; onSave: (s: CheckStatus, r: string, c: string[]) => Promise<void>
}) {
  const t = isToilet(a)
  const [st, setSt] = useState<CheckStatus | ''>('')
  const [ok, setOk] = useState<string[]>([])
  const [rm, setRm] = useState('')
  const [busy, setBusy] = useState(false)
  const d = hav(shot.at.lat, shot.at.lng, a.lat, a.lng)
  const opts: [CheckStatus, CheckStatus] = t ? ['clean', 'dirty'] : ['cleaned', 'garbage']
  return (
    <div className="sheet-back"><div className="sheet" role="dialog" aria-label={a.label}>
      <div className="sheet-h"><b>{a.label}</b><button className="x" onClick={onCancel} aria-label="Cancel"><Icon n="close" /></button></div>
      <Preview shot={shot} />
      {d > radius ? <p className="warnbox"><Icon n="warn" size={16} /> This photo is {fmtD(d)} from the {t ? 'toilet' : 'GVP'}. Only photos within {radius} m count as verified.</p>
        : <p className="okbox"><Icon n="check" size={16} /> {Math.round(d)} m from the {t ? 'toilet' : 'GVP'} · GPS ±{Math.round(shot.at.acc)} m</p>}
      <label className="lbl">What did you find?</label>
      <div className="chips two">
        <button className={st === opts[0] ? 'on good' : ''} onClick={() => setSt(opts[0])}>{RESULT[opts[0]]}</button>
        <button className={st === opts[1] ? 'on bad' : ''} onClick={() => setSt(opts[1])}>{RESULT[opts[1]]}</button>
      </div>
      {t && <>
        <label className="lbl">Tick what is OK <span className="note">({ok.length}/{toiletChecks.length})</span></label>
        <div className="chips">{toiletChecks.map(c => <button key={c} className={ok.includes(c) ? 'on good' : ''} aria-pressed={ok.includes(c)}
          onClick={() => setOk(x => (x.includes(c) ? x.filter(y => y !== c) : [...x, c]))}>{ok.includes(c) ? '✓ ' : ''}{c}</button>)}</div>
      </>}
      <label className="lbl" htmlFor="gr">Remark</label>
      <textarea id="gr" rows={2} value={rm} onChange={e => setRm(e.target.value)} placeholder={t ? 'e.g. no water since morning, caretaker informed' : 'e.g. garbage heap near shop, cleared by 11 am'} maxLength={300} />
      <button className="btn primary wide" disabled={!st || busy} onClick={async () => { setBusy(true); await onSave(st as CheckStatus, rm.trim(), ok) }}>
        {busy ? <Icon n="spinner" /> : <Icon n="check" />} Save
      </button>
    </div></div>
  )
}

interface InspForm { objective: string; place: string; status: string; violations: string[]; plastic: string; remark: string }
function InspSheet({ shot, onPhoto, onCancel, onSave, onFine }: { shot?: Shot; onPhoto: () => void; onCancel: () => void; onSave: (f: InspForm, s?: Shot) => Promise<void>; onFine: () => void }) {
  const saved = useRef<InspForm>(JSON.parse(sessionStorage.getItem('inspDraft') || 'null') || { objective: 'd2d', place: '', status: '', violations: [], plastic: '', remark: '' })
  const [f, setF] = useState<InspForm>(saved.current)
  const [busy, setBusy] = useState(false)
  useEffect(() => { sessionStorage.setItem('inspDraft', JSON.stringify(f)) }, [f])
  const o = OBJECTIVES[f.objective]
  const set = (p: Partial<InspForm>) => setF(x => ({ ...x, ...p }))
  useEffect(() => { if (!o.places.length && f.place !== o.n) set({ place: o.n }) }, [f.objective])
  const ready = f.place && f.status
  return (
    <div className="sheet-back"><div className="sheet" role="dialog" aria-label="New inspection">
      <div className="sheet-h"><b>New inspection</b><button className="x" onClick={() => { sessionStorage.removeItem('inspDraft'); onCancel() }} aria-label="Cancel"><Icon n="close" /></button></div>
      <label className="lbl">Objective</label>
      <div className="chips">{Object.entries(OBJECTIVES).map(([k, v]) => <button key={k} className={f.objective === k ? 'on' : ''} onClick={() => set({ objective: k, place: '', status: '', violations: [] })}>{v.n}</button>)}</div>
      {o.places.length > 0 && <label className="lbl">Place</label>}
      <div className="chips">{o.places.map(p => <button key={p} className={f.place === p ? 'on' : ''} onClick={() => set({ place: p })}>{p}</button>)}</div>
      <label className="lbl">Status</label>
      <div className="chips two">{o.st.map(([k, v]) => <button key={k} className={f.status === k ? 'on ' + (k === 'ok' ? 'good' : 'bad') : ''} onClick={() => set({ status: k, violations: k === 'ok' ? [] : f.violations })}>{v}</button>)}</div>
      {o.viol && f.status && f.status !== 'ok' && <>
        <label className="lbl">Violation <span className="note">(tick all that apply)</span></label>
        <div className="chips">{VIOLATIONS.map(v => <button key={v} className={f.violations.includes(v) ? 'on bad' : ''} onClick={() => set({ violations: f.violations.includes(v) ? f.violations.filter(x => x !== v) : [...f.violations, v] })}>{v}</button>)}</div>
        <label className="lbl" htmlFor="kg">Single-use plastic seized (kg)</label>
        <input id="kg" inputMode="decimal" value={f.plastic} onChange={e => set({ plastic: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" />
        <div className="infobox"><Icon n="receipt" size={16} /><div>Charging a fine? Save this inspection, then record the fine with photo + receipt.
          <button className="linkbtn" onClick={async () => { if (ready) { setBusy(true); await onSave(f, shot); sessionStorage.removeItem('inspDraft') } onFine() }}>{ready ? 'Save & record fine →' : 'Record fine →'}</button></div></div>
      </>}
      <label className="lbl" htmlFor="rm">Remark</label>
      <textarea id="rm" rows={2} value={f.remark} onChange={e => set({ remark: e.target.value })} placeholder="e.g. shop owner warned, bags seized" maxLength={300} />
      {shot ? <><Preview shot={shot} /><button className="btn ghost sm" onClick={onPhoto}><Icon n="camera" size={16} /> Retake photo</button></>
        : <button className="btn ghost wide" onClick={onPhoto}><Icon n="camera" /> Add photo (recommended)</button>}
      <button className="btn primary wide" disabled={!ready || busy} onClick={async () => { setBusy(true); await onSave(f, shot); sessionStorage.removeItem('inspDraft') }}>
        {busy ? <Icon n="spinner" /> : <Icon n="check" />} Save inspection
      </button>
    </div></div>
  )
}

// ---------------------------------------------------------------- fines
interface FineForm { client_id: string; offence: string; amount: string; kg: string; name: string; mobile: string; type: string; place: string; receipt: string; remark: string }

function FinesTab({ fines, onDuty, onNew }: { fines: Local<Fine>[]; onDuty: boolean; onNew: () => void }) {
  const live = fines.filter(f => f.status !== 'rejected')
  return (
    <main className="sm-main">
      <section className="sm-sec">
        <div className="sm-h"><h2>Fines today</h2><span className="count">{live.length} · {rs(live.reduce((s, f) => s + f.amount, 0))}</span></div>
        <p className="note">Every fine needs a photo of the violation taken here with GPS. If an amount is charged (cash only), also the receipt no. and a photo of the receipt. The state office checks each fine.</p>
        <button className="btn primary wide" disabled={!onDuty} onClick={onNew}><Icon n="plus" /> {onDuty ? 'New fine' : 'Start duty to record fines'}</button>
      </section>
      {fines.length > 0 && <section className="sm-sec">
        <ul className="flist">{fines.map(f => <FineItem key={f.client_id} f={f} />)}</ul>
      </section>}
    </main>
  )
}

const FINE_ST = { pending: { t: 'Waiting for state office check', c: 'mute', s: '○' }, approved: { t: 'Approved', c: 'good', s: '✓' }, rejected: { t: 'Rejected', c: 'bad', s: '✕' } }
function FineItem({ f }: { f: Local<Fine> }) {
  const [img, setImg] = useState('')
  useEffect(() => { if (f.evidence_photo_id) photoUrl(f.evidence_photo_id).then(setImg).catch(() => {}) }, [f.evidence_photo_id])
  const st = FINE_ST[f.status]
  return (
    <li>
      {img ? <img src={img} alt={`Evidence for ${f.offence_name}`} /> : <div className="ph none"><Icon n="receipt" /></div>}
      <div>
        <div className="fl-h"><b>{f.offence_name}</b><b>{rs(f.amount)}</b></div>
        {f.plastic_kg > 0 && <div className="small"><b>{f.plastic_kg} kg</b> seized</div>}
        <div className="small">{f.offender_name}{f.place ? ` · ${f.place}` : ''}</div>
        <div className="small note">{hhmm(f.taken_at)}{f.receipt_no ? ` · ${PAYMENT[f.payment_mode]} · receipt ${f.receipt_no}` : ' · no charge'}</div>
        <div className={'small gs ' + st.c}>{f._pending ? <span className="tag wait">uploading</span> : <>{st.s} {st.t}{f.review_note ? `: ${f.review_note}` : ''}</>}</div>
        {f.flags.length > 0 && f.status === 'pending' && <div className="small flagline"><Icon n="flag" size={14} /> {f.flags.map(x => x.text).join(' · ')}</div>}
      </div>
    </li>
  )
}

function FineSheet({ rates, ev, rc, fix, needAcc, onPhoto, onCancel, onSave }: {
  rates: Rates; ev?: Shot; rc?: Shot; fix: Fix | null; needAcc: number
  onPhoto: (k: 'ev' | 'rc') => void; onCancel: () => void; onSave: (f: FineForm, ev: Shot, rc?: Shot) => Promise<string | null>
}) {
  const [f, setF] = useState<FineForm>(() => ({ client_id: crypto.randomUUID(), offence: '', amount: '', kg: '', name: '', mobile: '', type: rates.offender_types[0], place: '', receipt: '', remark: '' }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (p: Partial<FineForm>) => { setF(x => ({ ...x, ...p })); setError('') }
  const rate = rates.rates.find(r => r.code === f.offence)
  const amt = +f.amount || 0
  const charged = amt > 0
  const plastic = /plastic/i.test(rate?.name || '')
  const problems = [
    !ev && 'photo of the violation',
    !rate && 'offence',
    f.amount === '' && 'amount (0 if no charge)',
    f.name.trim().length < 2 && "offender's name",
    f.mobile && !/^[6-9]\d{9}$/.test(f.mobile) && '10-digit mobile (or leave empty)',
    charged && f.receipt.trim().length < 3 && 'receipt no.',
    charged && !rc && 'photo of the receipt',
    f.offence === 'other' && f.remark.trim().length < 10 && 'details in remark',
    f.amount !== '' && !charged && !(+f.kg > 0) && f.remark.trim().length < 10 && 'what action was taken (remark), as amount is 0',
  ].filter(Boolean) as string[]
  return (
    <div className="sheet-back"><div className="sheet" role="dialog" aria-label="New fine">
      <div className="sheet-h"><b>New fine</b><button className="x" onClick={onCancel} aria-label="Cancel"><Icon n="close" /></button></div>

      <label className="lbl">1 · Photo of the violation <span className="note">(the offender / garbage / plastic, at the spot)</span></label>
      {ev ? <div className="shotrow"><Preview shot={ev} alt="Violation photo" /><div className="small"><span className="good">✓ GPS ±{Math.round(ev.at.acc)} m</span> · {hhmm(ev.t.toISOString())}
        <button className="btn ghost sm" onClick={() => onPhoto('ev')}><Icon n="camera" size={16} /> Retake</button></div></div>
        : <button className="btn ghost wide shotbtn" onClick={() => onPhoto('ev')}><Icon n="camera" /> Take photo of violation</button>}
      {!fix || fix.acc > needAcc ? <p className="note small">Camera opens only with GPS within ±{needAcc} m.</p> : null}

      <label className="lbl">2 · Offence</label>
      <div className="chips">{rates.rates.map(r => <button key={r.code} className={f.offence === r.code ? 'on bad' : ''} onClick={() => set({ offence: r.code })}>{r.name}</button>)}</div>

      <div className="two-in">
        <div><label className="lbl" htmlFor="amt">Amount (₹)</label>
          <input id="amt" inputMode="numeric" value={f.amount} onChange={e => set({ amount: e.target.value.replace(/[^\d]/g, '') })} placeholder="0 if no charge" /></div>
        <div><label className="lbl" htmlFor="kg">{plastic ? <b className="bad">Plastic seized (kg)</b> : 'Seized (kg)'} <span className="note">{plastic ? '' : '(if any)'}</span></label>
          <input id="kg" inputMode="decimal" value={f.kg} onChange={e => set({ kg: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" /></div>
      </div>

      <label className="lbl" htmlFor="on">3 · Offender / shop name</label>
      <input id="on" value={f.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Shree Ganesh Kirana" maxLength={80} autoComplete="off" />
      <div className="two-in">
        <div><label className="lbl" htmlFor="om">Mobile <span className="note">(optional)</span></label>
          <input id="om" inputMode="tel" value={f.mobile} onChange={e => set({ mobile: e.target.value.replace(/\D/g, '').slice(-10) })} placeholder="10 digits" /></div>
        <div><label className="lbl" htmlFor="ot">Type</label>
          <select id="ot" value={f.type} onChange={e => set({ type: e.target.value })}>{rates.offender_types.map(t => <option key={t}>{t}</option>)}</select></div>
      </div>
      <label className="lbl" htmlFor="op">Place / landmark</label>
      <input id="op" value={f.place} onChange={e => set({ place: e.target.value })} placeholder="e.g. near bus stand, main bazaar" maxLength={120} />

      {charged && <>
        <label className="lbl">4 · Payment: <b>Cash</b></label>
        <label className="lbl" htmlFor="rn">Receipt no.</label>
        <input id="rn" value={f.receipt} onChange={e => set({ receipt: e.target.value.toUpperCase() })} placeholder="as printed on the receipt" maxLength={40} autoComplete="off" />
        <label className="lbl">Photo of the receipt</label>
        {rc ? <div className="shotrow"><Preview shot={rc} alt="Receipt photo" /><div className="small"><span className="good">✓ GPS ±{Math.round(rc.at.acc)} m</span>
          <button className="btn ghost sm" onClick={() => onPhoto('rc')}><Icon n="camera" size={16} /> Retake</button></div></div>
          : <button className="btn ghost wide shotbtn" onClick={() => onPhoto('rc')}><Icon n="camera" /> Take photo of receipt</button>}
      </>}

      <label className="lbl" htmlFor="fr">Remark {f.offence === 'other' && <span className="bad">(required for Other)</span>}</label>
      <textarea id="fr" rows={2} value={f.remark} onChange={e => set({ remark: e.target.value })} placeholder="what happened" maxLength={500} />

      {error && <p className="errbox" role="alert"><Icon n="warn" size={16} /> {error}</p>}
      {problems.length > 0 && !error && <p className="note small">Still needed: {problems.join(', ')}.</p>}
      <p className="note small"><Icon n="shield" size={14} /> Saved with GPS, time and photo fingerprints. A fine cannot be edited or deleted after saving; the state office reviews it.</p>
      <button className="btn danger wide" disabled={problems.length > 0 || busy} onClick={async () => {
        setBusy(true)
        const e = await onSave(f, ev!, charged ? rc : undefined)
        setBusy(false)
        if (e) setError(e)
      }}>{busy ? <Icon n="spinner" /> : <Icon n="check" />} Save fine {f.amount !== '' ? rs(amt) : ''}{+f.kg > 0 ? ` · ${+f.kg} kg` : ''}</button>
    </div></div>
  )
}

function History() {
  const [rows, setRows] = useState<(Duty & { gvps_done: number; gvps_verified: number; gvps_total: number; toilets_done: number; toilets_verified: number; toilets_total: number; inspections: number; fines: number; fine: number })[] | null>(null)
  useEffect(() => { api<typeof rows>('/api/sm/history').then(setRows).catch(() => setRows([])) }, [])
  if (!rows) return <main className="sm-main"><p className="note pad"><Icon n="spinner" size={16} /> Loading…</p></main>
  return (
    <main className="sm-main">
      <section className="sm-sec"><div className="sm-h"><h2>Last 30 days</h2></div>
        {!rows.length ? <p className="note">No duty days yet.</p> : <ul className="hist">{rows.map(r => (
          <li key={r.date}>
            <div className="hd"><b>{new Date(r.date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</b>
              <span className={r.gvps_verified + r.toilets_verified >= r.gvps_total + r.toilets_total && r.gvps_total ? 'good' : 'bad'}>
                {r.gvps_verified}/{r.gvps_total} GVPs · {r.toilets_verified}/{r.toilets_total} toilets</span></div>
            <div className="small note">{hhmm(r.start_at)} – {r.stop_at ? hhmm(r.stop_at) : 'not stopped'} · {fmtD(r.dist_m)} · {r.inspections} inspections{r.fines ? ` · ${r.fines} fines ${rs(r.fine)}` : ''}</div>
          </li>))}</ul>}
      </section>
    </main>
  )
}
