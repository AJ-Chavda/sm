/** Start the server.  Dev: npm run dev  ·  Production: npm run build && npm start  (settings: docs/DEPLOY.md)
 *
 *  TLS_CERT / TLS_KEY (optional, testing on phones over Wi-Fi only): serve HTTPS directly, because phone browsers allow
 *  the camera and GPS only on HTTPS. In production Nginx does HTTPS and these stay empty. */
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { createApp } from './app.js'
import { HOST, PORT, SESSION_SECRET } from './config.js'

if (SESSION_SECRET.startsWith('dev-')) console.warn('WARNING: SESSION_SECRET is not set to a long random value. See docs/DEPLOY.md.')

const app = createApp()
const { TLS_CERT, TLS_KEY } = process.env
const server = TLS_CERT && TLS_KEY
  ? https.createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, app)
  : http.createServer(app)
server.listen(PORT, HOST, () => {
  console.log(`Swachhta Marshal API on ${TLS_CERT ? 'https' : 'http'}://${HOST}:${PORT}`)
})
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => server.close(() => process.exit(0)))
