import { useEffect, useRef } from 'react'
import maplibregl, { type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { STATUS, type DayRow } from './status'

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features })

/** Gujarat: every ULB filled by today's status; marshals on duty shown at their last GPS point. */
export function StateMap({ geo, rows, selected, onSelect }: {
  geo: { code: string; polygons: number[][][][] }[] | null; rows: DayRow[]; selected: string | null; onSelect: (code: string) => void
}) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const ready = useRef(false)
  const tip = useRef<maplibregl.Popup | null>(null)
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style: 'https://tiles.openfreemap.org/styles/positron', center: [71.4, 22.6], zoom: 5.9, attributionControl: { compact: true } })
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    m.on('style.load', () => {  // not 'load': that waits for every tile, which may never finish on a weak network
      m.addSource('ulbs', { type: 'geojson', data: fc([]), promoteId: 'code' })
      m.addSource('live', { type: 'geojson', data: fc([]) })
      m.addSource('dots', { type: 'geojson', data: fc([]) })
      m.addLayer({ id: 'u-fill', type: 'fill', source: 'ulbs', paint: { 'fill-color': ['get', 'col'], 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.95, 0.78] } })
      // 2px surface ring keeps neighbouring ULBs apart
      m.addLayer({ id: 'u-ring', type: 'line', source: 'ulbs', paint: { 'line-color': '#ffffff', 'line-width': 1.5 } })
      m.addLayer({ id: 'u-sel', type: 'line', source: 'ulbs', filter: ['==', ['get', 'code'], ''], paint: { 'line-color': '#0f1b2a', 'line-width': 3 } })
      // at state level ULBs are too small to see: one status-coloured dot each; boundaries take over when zoomed in
      m.addLayer({ id: 'u-dot', type: 'circle', source: 'dots', maxzoom: 9.5,
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 4.5, 9, 8], 'circle-color': ['get', 'col'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 8.5, 1, 9.5, 0], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 8.5, 1, 9.5, 0] } })
      m.addLayer({ id: 'u-dot-sel', type: 'circle', source: 'dots', maxzoom: 9.5, filter: ['==', ['get', 'code'], ''], paint: { 'circle-radius': 11, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#0f1b2a', 'circle-stroke-width': 2.5 } })
      m.addLayer({ id: 'live', type: 'circle', source: 'live', minzoom: 9, paint: { 'circle-radius': 6, 'circle-color': '#4285f4', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } })
      let hover: string | null = null
      const onHover = (e: maplibregl.MapLayerMouseEvent) => {
        const f = e.features?.[0]
        if (!f) return
        const code = String(f.properties!.code)
        if (hover !== code) { if (hover) m.setFeatureState({ source: 'ulbs', id: hover }, { hover: false }); hover = code; m.setFeatureState({ source: 'ulbs', id: code }, { hover: true }) }
        m.getCanvas().style.cursor = 'pointer'
        const r = rowsRef.current.find(x => x.code === code)
        if (!r) return
        const s = STATUS[r.status]
        const html = `<b>${r.name}</b><div>${s.icon} ${s.label}${r.marshal ? ' · ' + r.marshal.name : ''}</div><div>GVPs verified ${r.gvps_verified}/${Math.max(2, r.gvps.length)}</div>`
        if (!tip.current) tip.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'maptip' })
        tip.current.setLngLat(e.lngLat).setHTML(html).addTo(m)
      }
      const onLeave = () => { if (hover) m.setFeatureState({ source: 'ulbs', id: hover }, { hover: false }); hover = null; m.getCanvas().style.cursor = ''; tip.current?.remove() }
      for (const l of ['u-fill', 'u-dot']) {
        m.on('mousemove', l, onHover)
        m.on('mouseleave', l, onLeave)
        m.on('click', l, e => { const c = e.features?.[0]?.properties?.code; if (c) onSelect(String(c)) })
      }
      ready.current = true
      sync()
    })
    map.current = m
    const ro = new ResizeObserver(() => m.resize())
    ro.observe(el.current!)
    return () => { ro.disconnect(); m.remove() }
  }, [])

  function sync() {
    const m = map.current
    if (!m || !ready.current || !geo) return
    const by = new Map(rows.map(r => [r.code, r]))
    ;(m.getSource('ulbs') as GeoJSONSource).setData(fc(geo.map(g => {
      const r = by.get(g.code)
      return { type: 'Feature', properties: { code: g.code, col: STATUS[r?.status ?? 'no_marshal'].col }, geometry: { type: 'MultiPolygon', coordinates: g.polygons } }
    })))
    ;(m.getSource('dots') as GeoJSONSource).setData(fc(geo.map(g => {
      let sx = 0, sy = 0, n = 0
      for (const [x, y] of g.polygons[0][0]) { sx += x; sy += y; n++ }
      return { type: 'Feature', properties: { code: g.code, col: STATUS[by.get(g.code)?.status ?? 'no_marshal'].col }, geometry: { type: 'Point', coordinates: [sx / n, sy / n] } }
    })))
    m.setFilter('u-dot-sel', ['==', ['get', 'code'], selected ?? ''])
    ;(m.getSource('live') as GeoJSONSource).setData(fc(rows.filter(r => r.status === 'on_duty' && r.last_pos).map(r => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [r.last_pos![1], r.last_pos![0]] } }))))
    m.setFilter('u-sel', ['==', ['get', 'code'], selected ?? ''])
  }
  useEffect(sync, [geo, rows, selected])

  return <div ref={el} className="statemap" aria-label="Map of ULBs coloured by today's status" />
}
