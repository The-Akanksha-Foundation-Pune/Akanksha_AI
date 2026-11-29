import { useEffect, useId, useRef } from 'react'

// The Prism spinner, shown while Prism is finding an answer. Ported from the user's "Prism Spinner" Motion
// artifact (https://claude.ai/artifact/6Z5KHrmG2DYhM2JfrokiZz, 29 Nov 2026), colours as recoloured there:
// an arc that starts as one white thread of light and fans into seven colours toward its head, led by a
// twinkling star, chasing round a clear glass prism that turns the other way. One loop is 3 seconds.
// The film is drawn at 1080 px; here it is 30 to 50 px, so outlines are thickened to stay visible
// (styles in App.css under "Prism spinner"). Reduced-motion users get one still frame.
const C = 540, RM = 300, GAP = 13, W = 12, LOOP = 3, L = (270 * Math.PI) / 180, MIN = 0.35, N = 40, PR = 118
const COLORS = ['#FF3B30', '#FF9500', '#FFD60A', '#34C759', '#0091B8', '#00578C', '#7567FB'] // red outermost, violet inside
const TAU3 = (2 * Math.PI) / 3
const VIEW = 790 // the part of the 1080 frame that is drawn

const clamp01 = (x) => Math.min(1, Math.max(0, x))
const seg = (p, a, b) => clamp01((p - a) / (b - a))
const eio = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
const f1 = (n) => n.toFixed(1)

function draw(el, t, gap) {
  const u = (((t / LOOP) % 1) + 1) % 1, p2 = u * 2, cyc = Math.floor(p2), p = p2 - cyc
  // The arc stretches, then its tail catches up; the whole thing turns half a revolution per loop.
  const head = L * eio(seg(p, 0, 0.55)), tail = L * eio(seg(p, 0.3, 1))
  const base = Math.PI * u + cyc * L - Math.PI / 2
  const a0 = base + tail, a1 = base + head + MIN
  const path = (r, s0, s1) => {
    let d = ''
    for (let j = 0; j <= N; j++) {
      const s = s0 + ((s1 - s0) * j) / N, ang = a0 + (a1 - a0) * s, rr = r(s)
      d += (j ? 'L' : 'M') + f1(C + rr * Math.cos(ang)) + ' ' + f1(C + rr * Math.sin(ang))
    }
    return d
  }
  const fan = (s) => eio(clamp01((s - 0.1) / 0.75))
  el.bands.forEach((b, i) => b.setAttribute('d', path((s) => RM + (3 - i) * gap * fan(s), 0, 1)))
  const tailD = path(() => RM, 0, 0.32)
  el.thread.setAttribute('d', tailD); el.threadEdge.setAttribute('d', tailD)
  const sx = C + RM * Math.cos(a1), sy = C + RM * Math.sin(a1), tw = 1 + 0.3 * Math.sin(2 * Math.PI * 6 * u)
  el.star.setAttribute('transform', `translate(${f1(sx)} ${f1(sy)}) rotate(${f1(u * 360)}) scale(${tw.toFixed(3)})`)
  // The centre: a glass prism with rounded corners, turning the other way; a shine crosses it on each stretch.
  const open = Math.sin(Math.PI * p), rot = -TAU3 * u, size = PR * (1 + 0.04 * open)
  const tri = (rad, cr) => {
    const V = [0, 1, 2].map((k) => { const g = rot - Math.PI / 2 + k * TAU3; return [C + rad * Math.cos(g), C + rad * Math.sin(g)] })
    const toward = (A, B, d) => { const l = Math.hypot(B[0] - A[0], B[1] - A[1]); return [A[0] + ((B[0] - A[0]) * d) / l, A[1] + ((B[1] - A[1]) * d) / l] }
    let d = ''
    for (let k = 0; k < 3; k++) {
      const P = V[k], a = toward(P, V[(k + 2) % 3], cr), b = toward(P, V[(k + 1) % 3], cr)
      d += `${k ? 'L' : 'M'}${f1(a[0])} ${f1(a[1])} Q${f1(P[0])} ${f1(P[1])} ${f1(b[0])} ${f1(b[1])}`
    }
    return d + 'Z'
  }
  const outer = tri(size, 30)
  el.body.setAttribute('d', outer); el.clip.setAttribute('d', outer)
  el.bevel.setAttribute('d', tri(size * 0.66, 16))
  const sw = eio(seg(p, 0.15, 0.85))
  el.sheen.setAttribute('transform', `translate(${f1(C - 170 + 340 * sw)} ${C}) rotate(28)`)
  el.sheen.style.opacity = (0.6 * Math.sin(Math.PI * sw)).toFixed(3)
  el.core.setAttribute('r', f1(8 + 4 * open))
}

export default function PrismSpinner({ size = 40, title }) {
  const ref = useRef(null)
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const px = VIEW / size // film units per screen pixel
  const band = Math.max(W, 0.9 * px), gap = Math.max(GAP, band + 1) // at small sizes the seven bands are widened so the colours still read

  useEffect(() => {
    const svg = ref.current
    const q = (s) => svg.querySelector(s)
    const el = {
      bands: Array.from(q('.ps-bands').children), thread: q('.ps-thread'), threadEdge: q('.ps-thread-edge'), star: q('.ps-star'),
      body: q('.ps-body'), clip: q('.ps-clipshape'), sheen: q('.ps-sheen'), bevel: q('.ps-bevel'), core: q('.ps-core'),
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { draw(el, 0.62, gap); return undefined }
    const start = performance.now()
    let raf = requestAnimationFrame(function frame(now) { draw(el, (now - start) / 1000, gap); raf = requestAnimationFrame(frame) })
    return () => cancelAnimationFrame(raf)
  }, [gap])

  const off = (1080 - VIEW) / 2
  return (
    <svg
      ref={ref} className="prism-spinner" width={size} height={size} viewBox={`${off} ${off} ${VIEW} ${VIEW}`}
      role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}
    >
      <defs>
        <linearGradient id={`${id}g`} x1="400" y1="400" x2="680" y2="680" gradientUnits="userSpaceOnUse">
          <stop offset="0" className="ps-glass-a" /><stop offset=".5" className="ps-glass-b" /><stop offset="1" className="ps-glass-c" />
        </linearGradient>
        <clipPath id={`${id}c`}><path className="ps-clipshape" /></clipPath>
      </defs>
      <circle className="ps-track" cx={C} cy={C} r={RM} fill="none" strokeWidth={Math.max(3, 0.8 * px)} />
      <g className="ps-bands" fill="none" strokeWidth={band} strokeLinecap="round" strokeLinejoin="round">
        {COLORS.map((c) => <path key={c} stroke={c} />)}
      </g>
      <path className="ps-thread-edge" fill="none" strokeWidth={18 + 2 * Math.max(1.5, 0.5 * px)} strokeLinecap="round" />
      <path className="ps-thread" fill="none" strokeWidth="18" strokeLinecap="round" />
      <path className="ps-star" d="M0 -26 Q3 -3 26 0 Q3 3 0 26 Q-3 3 -26 0 Q-3 -3 0 -26 Z" strokeWidth={Math.max(1.5, 0.3 * px)} />
      <g>
        <path className="ps-body" fill={`url(#${id}g)`} strokeWidth={Math.max(3, 1.1 * px)} strokeLinejoin="round" />
        <g clipPath={`url(#${id}c)`}><rect className="ps-sheen" x="-30" y="-200" width="60" height="400" /></g>
        <path className="ps-bevel" fill="none" strokeWidth={Math.max(3, 0.5 * px)} strokeLinejoin="round" />
        <circle className="ps-core" cx={C} cy={C} r="9" />
      </g>
    </svg>
  )
}
