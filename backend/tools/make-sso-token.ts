/** Reference for the PORTAL developer: how to sign the SSO token and build the redirect link.
 *
 *  Usage (testing):  npm run sso-token -- --role sm --ulb 802445 --sub 12345 --name "Ramesh Patel"
 *  Prints the link to open. The secret must match SSO_SECRET on the app server.
 *  The same takes about 10 lines in any language (PHP, Java, .NET): see docs/SSO.md. */
import crypto from 'node:crypto'
import { parseArgs } from 'node:util'
import jwt from 'jsonwebtoken'

const { values: a } = parseArgs({ options: {
  role: { type: 'string' }, ulb: { type: 'string' }, sub: { type: 'string' }, name: { type: 'string' }, mobile: { type: 'string' },
  app: { type: 'string', default: process.env.APP_URL ?? 'http://localhost:5174' },
  minutes: { type: 'string', default: '5' },  // link validity; the app refuses more than SSO_MAX_AGE_S
} })
if (!a.role || !['sm', 'state_admin'].includes(a.role) || !a.sub || !a.name || (a.role === 'sm' && !a.ulb)) {
  console.error('Usage: npm run sso-token -- --role sm|state_admin [--ulb 802445] --sub <portal user id> --name "<name>" [--mobile 98...] [--minutes 5] [--app https://...]')
  process.exit(2)
}
const now = Math.floor(Date.now() / 1000)
const token = jwt.sign({
  iss: process.env.SSO_ISSUER ?? 'swachhta-portal', aud: process.env.SSO_AUDIENCE ?? 'swachhta-marshal-app',
  sub: a.sub, name: a.name, role: a.role, ulb_code: a.ulb ?? null, mobile: a.mobile ?? null,
  iat: now, exp: now + Math.round(Number(a.minutes) * 60), jti: crypto.randomUUID(),
}, process.env.SSO_SECRET ?? 'dev-sso-secret-change-me', { algorithm: 'HS256' })
console.log(`${a.app!.replace(/\/+$/, '')}/sso#token=${token}`)
