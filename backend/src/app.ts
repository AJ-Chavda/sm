/** Swachhta Marshal API: the marshal's phone app and the state office dashboard. The route list is in docs/DEVELOPER.md. */
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import * as admin from './admin.js'
import type { Role } from './auth.js'
import { devToken, loginFromClaims, signedIn, stateAdmin, verifySso } from './auth.js'
import { DEV_LOGIN, FRONTEND_DIR, GVP_RADIUS_M, GVPS_PER_DAY, NEED_ACC_M, PHOTO_DIR, TOILETS_PER_DAY } from './config.js'
import * as db from './db.js'
import * as fines from './fines.js'
import { ULBS } from './geo.js'
import { errors, fail, str } from './http.js'
import * as portal from './portal.js'
import * as sm from './sm.js'

export function createApp() {
  db.db()  // open and bring the database up to date before the first request
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 'loopback')
  app.use(express.json({ limit: '2mb' }))

  const api = express.Router()

  // ---------------------------------------------------------------- auth
  /** Exchange the portal's SSO token for an app session */
  api.post('/auth/sso', (req, res) => { res.json(loginFromClaims(verifySso(str(req.body, 'token', { required: true })))) })

  api.get('/me', signedIn, async (req, res) => {
    const u = req.user!, m = await portal.ulbMaster()
    res.json({ ...u, ulb_name: u.ulb_code ? m.get(u.ulb_code)?.name ?? null : null })
  })

  /** Public settings the app needs before login */
  api.get('/config', (_req, res) => {
    res.json({ dev_login: DEV_LOGIN, gvps_per_day: GVPS_PER_DAY, toilets_per_day: TOILETS_PER_DAY, gvp_radius_m: GVP_RADIUS_M, need_acc_m: NEED_ACC_M })
  })

  /** DEV ONLY (DEV_LOGIN=1): sign in as any marshal or the state office */
  api.post('/dev/login', (req, res) => {
    if (!DEV_LOGIN) fail(404)
    const role = str(req.body, 'role', { required: true, pattern: /^(sm|state_admin)$/ }) as Role
    const ulb = role === 'sm' ? str(req.body, 'ulb_code', { required: true }) : null
    if (ulb && !ULBS.has(ulb)) fail(422, 'Unknown ULB.')
    const name = role === 'state_admin' ? 'State Office (demo)' : `Marshal · ${ULBS.get(ulb!)!.n}`
    res.json(loginFromClaims(verifySso(devToken(role, ulb, name))))
  })

  api.get('/dev/ulbs', async (_req, res) => {
    if (!DEV_LOGIN) fail(404)
    const m = await portal.ulbMaster()
    res.json([...m].map(([code, u]) => ({ code, name: u.name, district: u.district })).sort((a, b) => a.name.localeCompare(b.name)))
  })

  // ---------------------------------------------------------------- shared
  /** Boundary of one ULB */
  api.get('/geo/ulb/:code', signedIn, (req, res) => {
    const x = ULBS.get(req.params.code as string)
    if (!x) fail(404)
    res.json({ code: x!.c, name: x!.n, district: x!.d, zone: x!.z, bbox: x!.bb, polygons: x!.g })
  })

  /** All ULB boundaries (state dashboard map) */
  api.get('/geo/ulbs', stateAdmin, (_req, res) => {
    res.json([...ULBS].map(([code, x]) => ({ code, name: x.n, district: x.d, zone: x.z, polygons: x.g })))
  })

  /** All GVPs, high footfall areas and public toilets of a ULB (for the map) */
  api.get('/places/:code', signedIn, async (req, res) => {
    const code = req.params.code as string, u = req.user!
    if (!ULBS.has(code) || (u.role === 'sm' && code !== u.ulb_code)) fail(404)
    const out: Record<string, unknown> = {}
    for (const k of portal.KINDS) {
      const p = await portal.places(k, code)
      out[k] = { items: p.items, as_of: p.as_of ?? '', source: p.source, error: p.error ?? null }
    }
    res.json(out)
  })

  api.get('/photos/:pid', signedIn, (req, res) => {
    const p = db.one('SELECT * FROM photos WHERE id=?', req.params.pid)
    const u = req.user!
    if (!p || (u.role === 'sm' && p.ulb_code !== u.ulb_code)) fail(404)
    res.sendFile(path.join(PHOTO_DIR, p!.path), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' } })
  })

  // ---------------------------------------------------------------- marshal, fines, state office
  api.use('/sm', fines.sm)  // before sm.router: both are under /api/sm
  api.use('/sm', sm.router)
  api.use('/admin', fines.adm)
  api.use('/admin', admin.router)
  api.use((_req, _res) => fail(404))
  app.use('/api', api)

  // ---------------------------------------------------------------- DEV ONLY stand-in portal
  app.use('/mock-portal', portal.mock)

  // ---------------------------------------------------------------- frontend (built files), SPA fallback
  if (fs.existsSync(path.join(FRONTEND_DIR, 'index.html'))) {
    app.use(express.static(FRONTEND_DIR, { index: false, maxAge: '7d', setHeaders: (res, f) => {
      if (!f.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'no-cache')  // only hashed files are cached long
    } }))
    app.get(/.*/, (_req, res) => { res.sendFile(path.join(FRONTEND_DIR, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }) })
  }

  app.use(errors)
  return app
}
