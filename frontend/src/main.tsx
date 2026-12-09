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
 *   /sso#token=…   arrival from the portal (single sign-on)
 *   /dev-login     development only (DEV_LOGIN=1 on the server)
 *   /admin         state office dashboard (role state_admin)
 *   /              marshal app (role sm)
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

  if (path === '/sso') return <Sso onDone={sess => { setS(sess); go(sess.user.role === 'state_admin' ? '/admin' : '/') }} />
  if (path === '/dev-login') return <DevLogin onDone={sess => { setS(sess); go(sess.user.role === 'state_admin' ? '/admin' : '/') }} />
  if (!s) return <SignedOut />
  if (s.user.role === 'state_admin') { if (path !== '/admin') go('/admin'); return <Dashboard /> }
  if (path !== '/') go('/')
  return <MarshalApp />
}

function Sso({ onDone }: { onDone: (s: Session) => void }) {
  const [err, setErr] = useState('')
  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get('token') || new URLSearchParams(location.search).get('token')
    history.replaceState(null, '', '/sso') // never leave the token in the address bar or history
    if (!token) { setErr('This link has no login token. Open the app from the portal.'); return }
    api<Session>('/api/auth/sso', { token }).then(sess => { setSession(sess); onDone(sess) }).catch(e => setErr((e as Error).message))
  }, [])
  return <div className="gate">{err ? <><Icon n="warn" size={36} /><h1>Could not sign you in</h1><p>{err}</p></> : <><Icon n="spinner" size={32} /><p>Signing you in…</p></>}</div>
}

function SignedOut() {
  return <div className="gate"><div className="sm-brand">Swachhta Marshal</div><h1>Please open this app from the portal</h1>
    <p>Sign in on the portal with your marshal id and password, then tap <b>Swachhta Marshal</b>. You will come here already signed in.</p></div>
}

function DevLogin({ onDone }: { onDone: (s: Session) => void }) {
  const [ulbs, setUlbs] = useState<{ code: string; name: string; district: string }[] | null>(null)
  const [code, setCode] = useState('802445')
  const [err, setErr] = useState('')
  useEffect(() => { api<typeof ulbs>('/api/dev/ulbs').then(setUlbs).catch(() => setErr('Development login is turned off on this server.')) }, [])
  const login = (role: string) => api<Session>('/api/dev/login', { role, ulb_code: role === 'sm' ? code : null }).then(s => { setSession(s); onDone(s) }).catch(e => setErr((e as Error).message))
  return (
    <div className="gate">
      <div className="devflag">DEVELOPMENT LOGIN · not for production</div>
      <h1>Sign in for testing</h1>
      {err ? <p className="bad">{err}</p> : !ulbs ? <Icon n="spinner" /> : <>
        <label className="lbl" htmlFor="u">As the Swachhta Marshal of</label>
        <select id="u" value={code} onChange={e => setCode(e.target.value)}>{ulbs.map(u => <option key={u.code} value={u.code}>{u.name} ({u.district})</option>)}</select>
        <button className="btn primary wide" onClick={() => login('sm')}>Open marshal app</button>
        <button className="btn ghost wide" onClick={() => login('state_admin')}>Open state dashboard</button>
      </>}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /><DialogHost /></StrictMode>)
