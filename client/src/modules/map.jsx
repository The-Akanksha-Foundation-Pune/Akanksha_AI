import { useMemo } from 'react'

// Map of the cities (user request, 29 Nov 2026): when an answer compares schools, each school is a dot in
// its city, sized by the figure. The records say which city a school is in but not where in the city, so a
// dot's place inside its circle means nothing, and the three cities are not drawn to scale (Mumbai and Pune
// are 120 km apart, Nagpur 700 km away). The server's sql module decides when a result is a map (sql/map.js)
// and only does so when charts are switched on.
const CITY = {
  Mumbai: { x: 118, y: 118, c: 'var(--c1)' },
  Pune: { x: 318, y: 238, c: 'var(--c2)' },
  Nagpur: { x: 532, y: 100, c: 'var(--c3)' },
}
const W = 640, H = 356
const fmt = (n) => (Math.abs(n) >= 1000 ? n.toLocaleString('en-IN') : Number.isInteger(n) ? String(n) : n.toFixed(1))

// Places dots round a centre, biggest first, each at the nearest free spot on a spiral.
function pack(dots) {
  const placed = []
  for (const d of dots) {
    let a = 0, rad = 0
    for (let i = 0; i < 4000; i++) {
      const x = rad * Math.cos(a), y = rad * Math.sin(a)
      if (placed.every((p) => Math.hypot(p.x - x, p.y - y) >= p.r + d.r + 2.5)) { placed.push({ ...d, x, y }); break }
      a += 0.45; rad += 0.35
    }
  }
  return placed
}

export function SchoolMap({ map }) {
  const layout = useMemo(() => {
    const max = Math.max(...map.points.map((p) => p.value), 0) || 1
    return Object.entries(CITY).map(([city, at]) => {
      const dots = map.points.filter((p) => p.city === city).sort((a, b) => b.value - a.value)
        .map((p) => ({ ...p, r: 4 + 13 * Math.sqrt(Math.max(0, p.value) / max) }))
      const placed = pack(dots)
      const reach = Math.max(26, ...placed.map((d) => Math.hypot(d.x, d.y) + d.r)) + 8
      return { city, at, placed, reach }
    })
  }, [map])
  const ranked = [...map.points].sort((a, b) => b.value - a.value)
  const top = ranked[0], low = ranked[ranked.length - 1]
  return (
    <div className="map-card">
      <div className="chart-head"><span className="chart-title">{map.measure} by school<em> · {map.points.length} on the map</em></span></div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${map.measure} by school, grouped by city`}>
        <path className="map-link" d={`M${CITY.Mumbai.x},${CITY.Mumbai.y} L${CITY.Pune.x},${CITY.Pune.y}`} />
        <path className="map-link" d={`M${CITY.Pune.x},${CITY.Pune.y} L${CITY.Nagpur.x},${CITY.Nagpur.y}`} />
        {layout.map(({ city, at, placed, reach }) => (
          <g key={city} transform={`translate(${at.x},${at.y})`}>
            <circle className="map-city" r={reach} />
            {placed.map((d) => (
              <circle key={d.label} className="map-dot" cx={d.x} cy={d.y} r={d.r} fill={at.c}>
                <title>{`${d.school} (${d.label}), ${city}: ${fmt(d.value)}`}</title>
              </circle>
            ))}
            <text className="map-name" y={reach + 16} textAnchor="middle">{city}{placed.length ? ` · ${placed.length}` : ' · none'}</text>
          </g>
        ))}
      </svg>
      <div className="map-foot">
        {top && low && top !== low && <span>Highest: <b>{top.label}</b> ({fmt(top.value)}) · Lowest: <b>{low.label}</b> ({fmt(low.value)}). </span>}
        A larger dot means a higher figure. Schools are grouped by city; where a dot sits inside its city is not its real location.
        {map.unplaced?.length > 0 && <span> Not on the map: {map.unplaced.join(', ')}.</span>}
      </div>
    </div>
  )
}

export default function MapBlock({ message }) {
  if (message.pending) return null
  const fromStep = [...(message.steps || [])].reverse().find((s) => s.module === 'sql' && s.status === 'done' && s.ui?.map)?.ui.map
  const map = fromStep || message.extras?.map
  if (!map?.points?.length) return null
  return <SchoolMap map={map} />
}
