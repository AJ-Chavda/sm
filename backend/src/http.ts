/** Errors and request-field helpers shared by the routes. Every error reaches the client as {"error": "..."}. */
import type { ErrorRequestHandler, Request } from 'express'
import multer from 'multer'
import { MAX_PHOTO_MB } from './config.js'

export class HttpError extends Error {
  constructor(public status: number, message = '') {
    super(message || ({ 401: 'Not signed in.', 403: 'Not allowed.', 404: 'Not found.' } as Record<number, string>)[status] || 'Error')
  }
}
export const fail = (status: number, message?: string): never => { throw new HttpError(status, message) }

type Src = Record<string, unknown> | undefined

/** A text field (form or JSON body, or query). Missing + required -> 422. */
export function str(src: Src, name: string, o: { required?: boolean; def?: string; min?: number; max?: number; pattern?: RegExp } = {}): string {
  const v = src?.[name]
  if (v === undefined || v === null || (v === '' && o.required)) {
    if (o.required) fail(422, `"${name}" is required.`)
    return o.def ?? ''
  }
  const s = String(v)
  if (o.min !== undefined && s.length < o.min) fail(422, `"${name}" must be at least ${o.min} characters.`)
  if (o.max !== undefined && s.length > o.max) fail(422, `"${name}" must be at most ${o.max} characters.`)
  if (o.pattern && !o.pattern.test(s)) fail(422, `"${name}" is not valid.`)
  return s
}

/** A number field. Missing + required, not a number, or out of range -> 422. */
export function num(src: Src, name: string, o: { required?: boolean; def?: number; min?: number; max?: number; int?: boolean } = {}): number {
  const v = src?.[name]
  if (v === undefined || v === null || v === '') {
    if (o.required || o.def === undefined) fail(422, `"${name}" is required.`)
    return o.def!
  }
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  if (!Number.isFinite(n) || (o.int && !Number.isInteger(n))) fail(422, `"${name}" must be a number.`)
  if (o.min !== undefined && n < o.min) fail(422, `"${name}" must be at least ${o.min}.`)
  if (o.max !== undefined && n > o.max) fail(422, `"${name}" must be at most ${o.max}.`)
  return n
}

/** Uploaded file of a multipart field (multer .any()). */
export function file(req: Request, name: string): Express.Multer.File | undefined {
  const fs = req.files as Express.Multer.File[] | undefined
  return fs?.find(f => f.fieldname === name && f.size > 0)
}

/** Multipart form parser: files kept in memory (photos are checked before they are written). */
export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_MB * 1024 * 1024, files: 4, fields: 40 } }).any()

export const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d

export const errors: ErrorRequestHandler = (e, _req, res, _next) => {
  if (e instanceof HttpError) return void res.status(e.status).json({ error: e.message })
  if (e instanceof multer.MulterError) {
    return void res.status(e.code === 'LIMIT_FILE_SIZE' ? 413 : 422).json({ error: e.code === 'LIMIT_FILE_SIZE' ? 'Photo is too large.' : `Upload refused (${e.message}).` })
  }
  if (e?.type === 'entity.parse.failed') return void res.status(422).json({ error: 'Body is not valid JSON.' })
  if (e?.type === 'entity.too.large') return void res.status(413).json({ error: 'Request is too large.' })
  console.error(e)
  res.status(500).json({ error: 'Server error. Try again.' })
}
