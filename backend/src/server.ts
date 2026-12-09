/** Start the server.  Dev: npm run dev  ·  Production: npm run build && npm start  (settings: docs/DEPLOY.md)
 *
 *  TLS_CERT / TLS_KEY (optional, testing on phones over Wi-Fi only): serve HTTPS directly, because phone browsers allow
 *  the camera and GPS only on HTTPS. In production Nginx does HTTPS and these stay empty. */
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { createApp } from './app.js'
import { DEV_LOGIN, HOST, PORT, SESSION_SECRET, SSO_SECRET } from './config.js'

if (DEV_LOGIN && !['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  console.error('Refusing to start: DEV_LOGIN=1 lets anyone sign in as anyone. Use it only with HOST=127.0.0.1.')
  process.exit(1)
}
if (!DEV_LOGIN && (SSO_SECRET.startsWith('dev-') || SESSION_SECRET.startsWith('dev-') || SSO_SECRET === SESSION_SECRET)) {
  console.warn('WARNING: SSO_SECRET / SESSION_SECRET are not set to long random (and different) values. See docs/DEPLOY.md.')
}

const app = createApp()
const { TLS_CERT, TLS_KEY } = process.env
const server = TLS_CERT && TLS_KEY
  ? https.createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, app)
  : http.createServer(app)
server.listen(PORT, HOST, () => {
  console.log(`Swachhta Marshal API on ${TLS_CERT ? 'https' : 'http'}://${HOST}:${PORT}${DEV_LOGIN ? '  (DEV_LOGIN on: /dev-login)' : ''}`)
})
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => server.close(() => process.exit(0)))
