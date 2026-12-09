import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/Icon'
import { ask } from '../ui/Dialog'
import { fmtD } from '../lib/geo'

export interface Fix { lat: number; lng: number; acc: number }
export interface Shot { frame: HTMLCanvasElement; at: Fix; t: Date }

const withTimeout = <T,>(p: Promise<T>, ms: number, fb: T) => Promise.race([p, new Promise<T>(r => setTimeout(() => r(fb), ms))])

/**
 * Full-screen camera. Returns the picture (up to 4000 px) with the GPS reading and time taken at the press.
 * The shutter only works when GPS accuracy is within needAcc metres. Stamping happens when the record is saved.
 */
export function Camera({ title, fix, needAcc, outside, onShot, onClose }: {
  title: string; fix: Fix | null; needAcc: number; outside: { d: number; ulb: string } | null
  onShot: (s: Shot) => void; onClose: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<MediaStreamTrack | null>(null)
  const capture = useRef<{ takePhoto: () => Promise<Blob> } | null>(null)
  const [err, setErr] = useState('')
  const [zoom, setZoom] = useState(1)
  const [zr, setZr] = useState({ min: 1, max: 5, hw: false })
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState(false)

  useEffect(() => {
    let stream: MediaStream | null = null, dead = false
    if (!navigator.mediaDevices?.getUserMedia) { setErr('Camera needs a secure (https) link.'); return }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } }, audio: false })
      .then(s => {
        if (dead) { s.getTracks().forEach(t => t.stop()); return }
        stream = s
        const t = s.getVideoTracks()[0]
        track.current = t
        const caps = (t.getCapabilities?.() ?? {}) as { zoom?: { min: number; max: number } }
        setZr(caps.zoom && caps.zoom.max > 1 ? { min: Math.max(1, caps.zoom.min), max: Math.min(10, caps.zoom.max), hw: true } : { min: 1, max: 5, hw: false })
        const IC = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> } }).ImageCapture
        capture.current = IC ? new IC(t) : null
        if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}) }
      })
      .catch(e => setErr(e.name === 'NotAllowedError' ? 'Camera permission is off. Allow camera for this app in the phone settings.' : 'Camera not available on this device.'))
    return () => { dead = true; stream?.getTracks().forEach(t => t.stop()) }
  }, [])

  const acc = fix ? Math.round(fix.acc) : null
  const accOk = acc != null && acc <= needAcc

  async function shoot() {
    const v = video.current
    if (!v || !v.videoWidth || !fix || busy) return
    if ((fix.acc ?? 999) > needAcc) return
    if (outside && !(await ask({ title: `You are outside ${outside.ulb}`, body: <>You are <b>{fmtD(outside.d)}</b> outside the ULB limit. The photo will be stamped <b>OUTSIDE ULB LIMIT</b>.</>, ok: 'Take photo anyway', tone: 'danger' }))) return
    const at = { ...fix }, t = new Date()
    setBusy(true); setFlash(true); setTimeout(() => setFlash(false), 150)
    navigator.vibrate?.(40)
    let src: CanvasImageSource = v, w = v.videoWidth, h = v.videoHeight
    if (capture.current) {
      const blob = await withTimeout(capture.current.takePhoto().catch(() => null), 3500, null)
      if (blob) { const b = await createImageBitmap(blob); src = b; w = b.width; h = b.height }
    }
    const crop = zr.hw ? 1 : zoom, cw = w / crop, ch = h / crop, k = Math.min(1, 4000 / Math.max(cw, ch))
    const frame = document.createElement('canvas')
    frame.width = Math.round(cw * k); frame.height = Math.round(ch * k)
    frame.getContext('2d')!.drawImage(src, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, frame.width, frame.height)
    setBusy(false)
    onShot({ frame, at, t })
  }

  const applyZoom = (z: number) => {
    const v = Math.max(zr.min, Math.min(zr.max, Math.round(z * 10) / 10))
    setZoom(v)
    if (zr.hw) track.current?.applyConstraints({ advanced: [{ zoom: v } as MediaTrackConstraintSet] }).catch(() => {})
  }
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ d: number; z: number } | null>(null)
  const dist = () => { const [a, b] = [...pts.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y) }

  return (
    <div className="cam" role="dialog" aria-label="Camera">
      <video ref={video} playsInline muted style={!zr.hw && zoom > 1 ? { transform: `scale(${zoom})` } : undefined} />
      <div className="cam-touch"
        onPointerDown={e => { pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.current.size === 2) pinch.current = { d: dist(), z: zoom } }}
        onPointerMove={e => { if (!pts.current.has(e.pointerId)) return; pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pinch.current && pts.current.size === 2) applyZoom(pinch.current.z * dist() / pinch.current.d) }}
        onPointerUp={e => { pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null }}
        onPointerCancel={e => { pts.current.delete(e.pointerId); pinch.current = null }} />
      {flash && <div className="cam-flash" />}
      <div className="cam-top">
        <button className="cam-ic" onClick={onClose} aria-label="Close camera"><Icon n="close" /></button>
        <div className="cam-title">{title}</div>
      </div>
      <div className={'cam-gps ' + (!fix ? 'wait' : outside ? 'bad' : accOk ? 'ok' : 'weak')}>
        {!fix ? <><Icon n="spinner" size={14} /> Waiting for GPS…</>
          : outside ? <>⚠ Outside ULB limit · {fmtD(outside.d)}</>
            : accOk ? <>GPS ±{acc} m ✓</> : <><Icon n="spinner" size={14} /> GPS ±{acc} m · need ±{needAcc} m. Move to open sky…</>}
      </div>
      {err && <div className="cam-err">{err}</div>}
      <div className="cam-bottom">
        <div className="cam-zoom">
          {[1, 2, 3, 5].filter(z => z >= zr.min && z <= zr.max).map(z => (
            <button key={z} className={Math.abs(zoom - z) < 0.05 ? 'on' : ''} onClick={() => applyZoom(z)}>{z}×</button>
          ))}
          {![1, 2, 3, 5].some(z => Math.abs(zoom - z) < 0.05) && <span className="cam-zv">{zoom.toFixed(1)}×</span>}
        </div>
        <button className="shutter" disabled={!accOk || busy || !!err} onClick={shoot} aria-label="Take photo"><span /></button>
      </div>
    </div>
  )
}
