import { useState } from 'react'
import type { TrendDay } from './status'

const W = 520, H = 150, PAD = { l: 34, r: 10, t: 12, b: 24 }
const dShort = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

/** Small single-series bar chart with a hover tooltip and an optional reference line (e.g. "marshals registered"). */
export function BarTrend({ data, value, max, refLine, refLabel, title, fmt = String, color = '#1f5fbf' }: {
  data: TrendDay[]; value: (d: TrendDay) => number; max?: number; refLine?: number; refLabel?: string; title: string; fmt?: (n: number) => string; color?: string
}) {
  const [hi, setHi] = useState<number | null>(null)
  const top = Math.max(1, max ?? 0, refLine ?? 0, ...data.map(value))
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b, bw = iw / data.length
  const y = (v: number) => PAD.t + ih - (v / top) * ih
  const ticks = [0, Math.round(top / 2), top]
  const h = hi != null ? data[hi] : null
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} onMouseLeave={() => setHi(null)}>
          {ticks.map(t => <g key={t}><line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke={t ? '#e7e7e7' : '#c2c2c2'} /><text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" className="ax">{fmt(t)}</text></g>)}
          {data.map((d, i) => {
            const v = value(d), x = PAD.l + i * bw + 1, w = Math.max(2, bw - 2), yy = y(v), hh = PAD.t + ih - yy
            return <g key={d.date}>
              {hh > 0 && <path d={`M${x},${PAD.t + ih} V${yy + Math.min(4, hh)} q0,-4 4,-4 h${w - 8} q4,0 4,4 V${PAD.t + ih} Z`} fill={color} opacity={hi == null || hi === i ? 1 : 0.45} />}
              <rect x={PAD.l + i * bw} y={PAD.t} width={bw} height={ih} fill="transparent" onMouseEnter={() => setHi(i)} onTouchStart={() => setHi(i)} />
            </g>
          })}
          {refLine != null && <g><line x1={PAD.l} x2={W - PAD.r} y1={y(refLine)} y2={y(refLine)} stroke="#5d6b7c" strokeDasharray="4 4" /><text x={W - PAD.r} y={y(refLine) - 4} textAnchor="end" className="ax">{refLabel}</text></g>}
          {[0, Math.floor(data.length / 2), data.length - 1].map(i => data[i] && <text key={i} x={PAD.l + i * bw + bw / 2} y={H - 6} textAnchor="middle" className="ax">{dShort(data[i].date)}</text>)}
        </svg>
        {h && hi != null && <div className="tip" style={{ left: `${((PAD.l + hi * bw + bw / 2) / W) * 100}%` }}><b>{dShort(h.date)}</b><span>{fmt(value(h))}{refLine != null ? ` of ${refLine}` : ''}</span></div>}
      </div>
    </figure>
  )
}

/** Percentage line (0–100) with crosshair tooltip. */
export function LineTrend({ data, value, title, color = '#0f8a4a' }: { data: TrendDay[]; value: (d: TrendDay) => number | null; title: string; color?: string }) {
  const [hi, setHi] = useState<number | null>(null)
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b, step = iw / Math.max(1, data.length - 1)
  const x = (i: number) => PAD.l + i * step, y = (v: number) => PAD.t + ih - (v / 100) * ih
  const pts = data.map((d, i) => [i, value(d)] as const).filter(p => p[1] != null) as [number, number][]
  const path = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ')
  const h = hi != null ? data[hi] : null, hv = h ? value(h) : null
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}
          onMouseMove={e => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setHi(Math.max(0, Math.min(data.length - 1, Math.round((px - PAD.l) / step)))) }}
          onMouseLeave={() => setHi(null)}>
          {[0, 50, 100].map(t => <g key={t}><line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke={t ? '#e7e7e7' : '#c2c2c2'} /><text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" className="ax">{t}%</text></g>)}
          <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
          {hi != null && <line x1={x(hi)} x2={x(hi)} y1={PAD.t} y2={PAD.t + ih} stroke="#c2c2c2" />}
          {hi != null && hv != null && <circle cx={x(hi)} cy={y(hv)} r={4.5} fill={color} stroke="#fff" strokeWidth={2} />}
          {pts.length > 0 && <circle cx={x(pts[pts.length - 1][0])} cy={y(pts[pts.length - 1][1])} r={4} fill={color} stroke="#fff" strokeWidth={2} />}
          {[0, Math.floor(data.length / 2), data.length - 1].map(i => data[i] && <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="ax">{dShort(data[i].date)}</text>)}
        </svg>
        {h && hi != null && <div className="tip" style={{ left: `${(x(hi) / W) * 100}%` }}><b>{dShort(h.date)}</b><span>{hv == null ? 'No checks due' : `${Math.round(hv)}% · ${h.gvps_verified} of ${h.gvps_required}`}</span></div>}
      </div>
    </figure>
  )
}

/** One whole (all ULBs) split by status: tall segmented bar with a legend. */
export function StatusBar({ parts }: { parts: { key: string; label: string; n: number; col: string; icon: string; ink: string }[] }) {
  const total = parts.reduce((s, p) => s + p.n, 0) || 1
  return (
    <div className="segbar">
      <div className="seg-track" role="img" aria-label={parts.map(p => `${p.label} ${p.n}`).join(', ')}>
        {parts.filter(p => p.n).map(p => <div key={p.key} style={{ flex: p.n, background: p.col, color: p.ink }} title={`${p.label}: ${p.n}`}>{p.n / total > 0.07 ? p.n : ''}</div>)}
      </div>
      <ul className="seg-legend">{parts.map(p => <li key={p.key}><i style={{ background: p.col }} /><span>{p.icon} {p.label}</span><b>{p.n}</b></li>)}</ul>
    </div>
  )
}
