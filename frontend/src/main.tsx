import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, getSession, setSession, type Session } from './lib/api'
import MarshalApp from './sm/MarshalApp'
import Dashboard from './admin/Dashboard'
import { DialogHost } from './ui/Dialog'
import { Icon } from './ui/Icon'
import './styles.css'

/**
 * Routes
 *   /login   choose state office or a ULB (no password)
 *   /admin   state office dashboard (role state_admin)
 *   /        marshal app (role sm)
 */
function Root() {
  const [path, setPath] = useState(location.pathname)
  const [s, setS] = useState<Session | null>(getSession())
  useEffect(() => {
    const out = () => setS(null)
    addEventListener('sm:signed-out', out)
    return () => removeEventListener('sm:signed-out', out)
  }, [])
  const go = (p: string) => { history.replaceState(null, '', p); setPath(p) }

  if (!s) { if (path !== '/login') go('/login'); return <Login onDone={sess => { setS(sess); go(sess.user.role === 'state_admin' ? '/admin' : '/') }} /> }
  if (s.user.role === 'state_admin') { if (path !== '/admin') go('/admin'); return <Dashboard /> }
  if (path !== '/') go('/')
  return <MarshalApp />
}

function Login({ onDone }: { onDone: (s: Session) => void }) {
  const [ulbs, setUlbs] = useState<{ code: string; name: string; district: string }[] | null>(null)
  const [code, setCode] = useState(localStorage.getItem('smLastUlb') || '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api<{ code: string; name: string; district: string }[]>('/api/ulbs').then(setUlbs).catch(e => setErr((e as Error).message)) }, [])
  const login = (role: 'sm' | 'state_admin') => {
    if (role === 'sm' && !code) { setErr('Please choose your ULB.'); return }
    setBusy(true); setErr('')
    api<Session>('/api/auth/login', { role, ulb_code: role === 'sm' ? code : null })
      .then(sess => { if (role === 'sm') localStorage.setItem('smLastUlb', code); setSession(sess); onDone(sess) })
      .catch(e => { setErr((e as Error).message); setBusy(false) })
  }
  return (
    <div className="gate">
      <div className="sm-brand">Swachhta Marshal</div>
      <h1>Sign in</h1>
      {!ulbs ? (err ? <p className="bad">{err}</p> : <Icon n="spinner" />) : <>
        <label className="lbl" htmlFor="u">Your ULB</label>
        <select id="u" value={code} onChange={e => setCode(e.target.value)}>
          <option value="">— Select ULB —</option>
          {ulbs.map(u => <option key={u.code} value={u.code}>{u.name} ({u.district})</option>)}
        </select>
        {err && <p className="bad">{err}</p>}
        <button className="btn primary wide" disabled={busy} onClick={() => login('sm')}>Open marshal app</button>
        <button className="btn ghost wide" disabled={busy} onClick={() => login('state_admin')}>Open state dashboard</button>
      </>}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /><DialogHost /></StrictMode>)
