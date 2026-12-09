import { apiForm, api } from './api'

/**
 * Offline-safe uploads. Every photo/inspection/track batch is first stored in IndexedDB, then sent.
 * If there is no network it stays queued and is retried when the phone is back online.
 */
export interface Job { id: string; url: string; kind: 'form' | 'json'; fields?: Record<string, string>; blob?: Blob; blobs?: Record<string, Blob>; json?: unknown; label: string; t: number }

const DB = 'sm-queue'
let dbp: Promise<IDBDatabase> | null = null
const db = () => (dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1)
  r.onupgradeneeded = () => r.result.createObjectStore('jobs', { keyPath: 'id' })
  r.onsuccess = () => res(r.result)
  r.onerror = () => rej(r.error)
}))
const store = async (mode: IDBTransactionMode) => (await db()).transaction('jobs', mode).objectStore('jobs')
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })

export const pending = async () => (await req((await store('readonly')).getAll())) as Job[]

const listeners = new Set<(n: number) => void>()
export const onQueue = (f: (n: number) => void) => { listeners.add(f); return () => { listeners.delete(f) } }
const notify = async () => { const n = (await pending()).length; listeners.forEach(f => f(n)) }

export async function enqueue(job: Omit<Job, 'id' | 't'>) {
  const j: Job = { ...job, id: crypto.randomUUID(), t: Date.now() }
  await req((await store('readwrite')).put(j))
  await notify()
  return flush()
}

let flushing: Promise<{ sent: number; failed: number; last?: unknown; refused?: string }> | null = null
/** Sends queued jobs in order. Network errors keep the job; server refusals (4xx) drop it and report the reason. */
export function flush(onRefused?: (job: Job, msg: string) => void) {
  if (flushing) return flushing
  flushing = (async () => {
    let sent = 0, failed = 0, last: unknown, refused: string | undefined
    const jobs = (await pending()).sort((a, b) => a.t - b.t)
    for (const j of jobs) {
      try {
        if (j.kind === 'json') last = await api(j.url, j.json)
        else {
          const f = new FormData()
          for (const [k, v] of Object.entries(j.fields || {})) f.append(k, k === 'device_now' ? new Date().toISOString() : v) // phone clock when sending
          if (j.blob) f.append('photo', j.blob, 'photo.jpg')
          for (const [k, b] of Object.entries(j.blobs || {})) f.append(k, b, `${k}.jpg`)
          last = await apiForm(j.url, f)
        }
        await req((await store('readwrite')).delete(j.id))
        sent++
      } catch (e) {
        const status = (e as { status?: number }).status
        if (status && status >= 400 && status < 500 && status !== 401) {
          await req((await store('readwrite')).delete(j.id))
          onRefused?.(j, (e as Error).message)
          refused = (e as Error).message
          dispatchEvent(new CustomEvent('sm:refused', { detail: { label: j.label, msg: refused } }))
        } else { failed++; break } // offline or server down: keep the rest in order
      }
    }
    await notify()
    return { sent, failed, last, refused }
  })().finally(() => { flushing = null })
  return flushing
}

addEventListener('online', () => { flush() })
setInterval(() => { if (navigator.onLine) flush() }, 30000)
