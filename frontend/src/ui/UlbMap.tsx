import { useEffect, useRef, useState } from 'react'
import maplibregl, { type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { TOILET_TYPE, type Places, type Ulb } from '../lib/types'
import { Icon } from './Icon'

export interface Target { id: string | number; lat: number; lng: number; label: string; text?: string; toilet?: boolean; state: 'todo' | 'done' | 'unverified' | 'garbage' }
export interface Spot { id: string; lat: number; lng: number; bad: boolean }

const STATE_COL = { todo: '#1f5fbf', done: '#0aac23', unverified: '#f18a59', garbage: '#dc3c3d' }
/** Place layers: colour + a letter in the legend and popup, never colour alone. */
export const LAYERS = {
  gvpP: { label: 'GVP · pending', col: '#dc3c3d', sym: 'G' },
  gvpC: { label: 'GVP · cleaned', col: '#0aac23', sym: 'G' },
  hfa: { label: 'High footfall', col: '#c2338a', sym: 'H' },
  toilet: { label: 'Toilet', col: '#1f78b4', sym: 'T' },
} as const
type LayerKey = keyof typeof LAYERS
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features })
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const pt = (lat: number, lng: number, p: Record<string, unknown>): GeoJSON.Feature => ({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [lng, lat] } })

/** One ULB: boundary, every GVP / high footfall area / toilet, today's numbered targets, the walked route, spots and "me". */
export function UlbMap({ ulb, places, targets = [], track = [], spots = [], me, height, onTarget, focus }: {
  ulb: Ulb | null; places?: Places | null; targets?: Target[]; track?: [number, number][]; spots?: Spot[]
  me?: { lat: number; lng: number; acc?: number } | null; height?: string; onTarget?: (id: Target['id']) => void
  focus?: { lat: number; lng: number } | null
}) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const ready = useRef(false)
  const pins = useRef<maplibregl.Marker[]>([])
  const meMk = useRef<maplibregl.Marker | null>(null)
  const fitted = useRef('')
  const lastFit = useRef<maplibregl.LngLatBoundsLike | null>(null)
  const moved = useRef(false)
  const [full, setFull] = useState(false)
  const [on, setOn] = useState<Record<LayerKey, boolean>>({ gvpP: true, gvpC: true, hfa: true, toilet: true })
  const [sat, setSat] = useState(false)

  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style: 'https://tiles.openfreemap.org/styles/liberty', center: [71.6, 22.5], zoom: 6, attributionControl: { compact: true } })
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    m.on('style.load', () => {  // not 'load': that waits for every tile, which may never finish on a weak network
      m.addSource('esri', { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Esri' })
      m.addLayer({ id: 'sat', type: 'raster', source: 'esri', layout: { visibility: 'none' } })
      for (const id of ['ulb', 'track', 'spots', 'acc', 'places']) m.addSource(id, { type: 'geojson', data: fc([]) })
      m.addLayer({ id: 'ulb-f', type: 'fill', source: 'ulb', paint: { 'fill-color': '#1f5fbf', 'fill-opacity': 0.05 } })
      m.addLayer({ id: 'ulb-l', type: 'line', source: 'ulb', paint: { 'line-color': '#f08a00', 'line-width': 3 } })
      m.addLayer({ id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '#4285f4', 'fill-opacity': 0.13 } })
      m.addLayer({ id: 'track-c', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7 } })
      m.addLayer({ id: 'track', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#7a4fc4', 'line-width': 4 } })
      m.addLayer({
        id: 'places', type: 'circle', source: 'places',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 14, 6, 17, 9],
          'circle-color': ['match', ['get', 'k'], 'gvpP', LAYERS.gvpP.col, 'gvpC', LAYERS.gvpC.col, 'hfa', LAYERS.hfa.col, LAYERS.toilet.col],
          'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5,
        },
      })
      m.addLayer({ id: 'places-t', type: 'symbol', source: 'places', minzoom: 14,
        layout: { 'text-field': ['get', 's'], 'text-size': 10, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true },
        paint: { 'text-color': '#fff' } })
      m.addLayer({ id: 'spots', type: 'circle', source: 'spots', paint: { 'circle-radius': 6, 'circle-color': ['case', ['get', 'bad'], '#dc3c3d', '#0aac23'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } })
      m.on('click', 'places', e => {
        const f = e.features?.[0]
        if (!f) return
        const p = f.properties as Record<string, string>
        const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates
        new maplibregl.Popup({ className: 'maptip', maxWidth: '260px' }).setLngLat([lng, lat])
          .setHTML(`<b>${esc(p.t)}</b><div class="pk" style="--c:${LAYERS[p.k as LayerKey].col}">${esc(LAYERS[p.k as LayerKey].label)}</div>${p.d ? `<div>${esc(p.d)}</div>` : ''}`
            + `<a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noopener">Navigate ↗</a>`).addTo(m)
      })
      m.on('mouseenter', 'places', () => { m.getCanvas().style.cursor = 'pointer' })
      m.on('mouseleave', 'places', () => { m.getCanvas().style.cursor = '' })
      ready.current = true
      sync()
    })
    map.current = m
    m.on('dragstart', () => { moved.current = true })
    m.on('zoomstart', e => { if ((e as { originalEvent?: unknown }).originalEvent) moved.current = true })
    // until the user moves the map, keep the whole ULB + all targets in view when the box changes size (first layout, full screen)
    const ro = new ResizeObserver(() => { m.resize(); if (!moved.current && lastFit.current) m.fitBounds(lastFit.current, { padding: 36, duration: 0 }) })
    ro.observe(el.current!)
    return () => { ro.disconnect(); m.remove() }
  }, [])

  function placeFeatures(): GeoJSON.Feature[] {
    if (!places) return []
    const out: GeoJSON.Feature[] = []
    for (const g of places.gvps.items) {
      const k: LayerKey = g.status === 'P' ? 'gvpP' : 'gvpC'
      if (on[k]) out.push(pt(g.lat, g.lng, { k, s: 'G', t: `GVP ${g.name || g.id}`, d: g.reported ? `Reported ${g.reported}` : '' }))
    }
    if (on.hfa) for (const h of places.footfall.items) out.push(pt(h.lat, h.lng, { k: 'hfa', s: 'H', t: h.name, d: h.category }))
    if (on.toilet) for (const t of places.toilets.items) out.push(pt(t.lat, t.lng, { k: 'toilet', s: 'T', t: `${TOILET_TYPE[t.type] || 'Toilet'} ${t.id}`, d: [t.address, t.ward && `Ward ${t.ward}`].filter(Boolean).join(' · ') }))
    return out
  }

  function sync() {
    const m = map.current
    if (!m || !ready.current) return
    const src = (id: string) => m.getSource(id) as GeoJSONSource
    m.setLayoutProperty('sat', 'visibility', sat ? 'visible' : 'none')
    src('ulb').setData(fc(ulb ? [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: ulb.g } }] : []))
    src('track').setData(fc(track.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: track.map(([la, lo]) => [lo, la]) } }] : []))
    src('spots').setData(fc(spots.map(s => pt(s.lat, s.lng, { bad: s.bad }))))
    src('places').setData(fc(placeFeatures()))
    const c: number[][] = []
    if (me?.acc) for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2; c.push([me.lng + (me.acc * Math.cos(a)) / (111320 * Math.cos((me.lat * Math.PI) / 180)), me.lat + (me.acc * Math.sin(a)) / 110540]) }
    src('acc').setData(fc(c.length ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [c] } }] : []))

    pins.current.forEach(p => p.remove())
    pins.current = targets.map((t, i) => {
      const d = document.createElement('button')
      d.className = 'tpin' + (t.toilet ? ' toilet' : '')
      d.style.setProperty('--c', STATE_COL[t.state])
      d.innerHTML = `<span>${t.state === 'todo' ? esc(t.text ?? String(i + 1)) : t.state === 'garbage' ? '!' : '✓'}</span>`
      d.setAttribute('aria-label', t.label)
      d.title = t.label
      d.onclick = () => onTarget?.(t.id)
      return new maplibregl.Marker({ element: d, anchor: 'bottom' }).setLngLat([t.lng, t.lat]).addTo(m)
    })
    if (me) {
      if (!meMk.current) { const d = document.createElement('div'); d.className = 'medot'; meMk.current = new maplibregl.Marker({ element: d }).setLngLat([me.lng, me.lat]).addTo(m) }
      else meMk.current.setLngLat([me.lng, me.lat])
    } else { meMk.current?.remove(); meMk.current = null }

    const key = (ulb?.c || '') + targets.map(t => t.id).join()
    if (ulb && fitted.current !== key) {
      fitted.current = key
      const xs = [ulb.bb[0], ulb.bb[2], ...targets.map(t => t.lng)], ys = [ulb.bb[1], ulb.bb[3], ...targets.map(t => t.lat)]
      lastFit.current = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]
      moved.current = false
      m.fitBounds(lastFit.current, { padding: 36, duration: 0 })
    }
  }
  useEffect(sync, [ulb, places, targets, track, spots, me, on, sat])
  useEffect(() => { if (focus && map.current) moved.current = true; if (focus && map.current) map.current.flyTo({ center: [focus.lng, focus.lat], zoom: Math.max(map.current.getZoom(), 16) }) }, [focus])

  // full screen: Esc / phone back closes it
  useEffect(() => {
    if (!full) return
    history.pushState({ mapFull: true }, '')
    const back = () => setFull(false)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') history.back() }
    addEventListener('popstate', back)
    addEventListener('keydown', key)
    return () => { removeEventListener('popstate', back); removeEventListener('keydown', key) }
  }, [full])

  const n = {
    gvpP: places?.gvps.items.filter(g => g.status === 'P').length ?? 0, gvpC: places?.gvps.items.filter(g => g.status === 'C').length ?? 0,
    hfa: places?.footfall.items.length ?? 0, toilet: places?.toilets.items.length ?? 0,
  }
  const myPos = () => { if (me && map.current) map.current.flyTo({ center: [me.lng, me.lat], zoom: 17 }) }

  return (
    <div className={'mapbox' + (full ? ' full' : '')} style={!full && height ? { height } : undefined}>
      <div ref={el} className="ulbmap" />
      {places && (
        <div className="maplegend" role="group" aria-label="Map layers">
          {(Object.keys(LAYERS) as LayerKey[]).map(k => (
            <button key={k} className={on[k] ? 'on' : ''} aria-pressed={on[k]} onClick={() => setOn(o => ({ ...o, [k]: !o[k] }))}>
              <i style={{ background: LAYERS[k].col }}>{LAYERS[k].sym}</i>{LAYERS[k].label} <b>{n[k]}</b>
            </button>
          ))}
        </div>
      )}
      <div className="mapbtns">
        <button onClick={() => setSat(s => !s)} aria-pressed={sat} title="Satellite view">{sat ? 'Map' : 'Satellite'}</button>
        {me && <button onClick={myPos} aria-label="Go to my location" title="My location"><Icon n="pin" size={18} /></button>}
        <button onClick={() => (full ? history.back() : setFull(true))} aria-label={full ? 'Close full screen map' : 'Full screen map'} title={full ? 'Close' : 'Full screen'}>
          <Icon n={full ? 'close' : 'expand'} size={18} />
        </button>
      </div>
    </div>
  )
}
