// Own colours for a page or deck (user request, 9 Dec 2026: "make it flexible so it is not fixed on the set themes").
// A plan may carry `colors` besides its named theme; the named theme stays as the fallback. The model only picks
// colours: they are checked here so text stays readable whatever it picks (headings dark on white, white text on
// the dark slides, card backgrounds light).

const HEX = /^#?([0-9a-f]{6})$/i;
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c) => c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const lum = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrastWithWhite = (hex) => 1.05 / (lum(hex) + 0.05);
/** a mixed with b: t = 0 is a, t = 1 is b (hex without #) */
export const mix = (a, b, t) => hexOf(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));
const pick = (v) => { const m = String(v ?? '').trim().match(HEX); return m ? m[1].toUpperCase() : null; };

// darken toward black until white text on it (and it on white) reads at `ratio`
function darkEnough(hex, ratio) {
  let out = hex;
  for (let i = 0; i < 20 && contrastWithWhite(out) < ratio; i++) out = mix(out, '000000', 0.12);
  return out;
}
// lighten toward white until it is a background (luminance at least `min`)
function lightEnough(hex, min) {
  let out = hex;
  for (let i = 0; i < 20 && lum(out) < min; i++) out = mix(out, 'FFFFFF', 0.2);
  return out;
}

/** The model's colours, checked. Returns { ink, accent, soft, tint, series } as '#RRGGBB', or null. */
export function cleanColors(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ink = pick(raw.ink);
  const accent = pick(raw.accent);
  if (!ink || !accent) return null;
  const series = (Array.isArray(raw.series) ? raw.series : []).map(pick).filter(Boolean).slice(0, 4);
  while (series.length < 4) series.push([accent, mix(accent, ink, 0.4), mix(accent, 'FFFFFF', 0.35), mix(ink, 'FFFFFF', 0.3)][series.length]);
  const soft = lightEnough(pick(raw.soft) || mix(accent, 'FFFFFF', 0.88), 0.78);
  const out = {
    ink: darkEnough(ink, 7),
    accent: darkEnough(accent, 3),
    soft,
    tint: lightEnough(pick(raw.tint) || mix(soft, 'FFFFFF', 0.6), 0.9),
    series: series.map((c) => darkEnough(c, 1.6)), // bars must show on white
  };
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Array.isArray(v) ? v.map((c) => `#${c}`) : `#${v}`]));
}

/** The deck's colour set (pptx.js THEMES shape, hex without #) made from checked colours. */
export function deckColors(c) {
  const h = (x) => x.replace('#', '');
  const ink = h(c.ink), accent = h(c.accent), soft = h(c.soft);
  return {
    INK: ink,
    MUTED: mix(ink, 'FFFFFF', 0.4),
    ACCENT: mix(accent, 'FFFFFF', 0.6),
    SOFT: soft,
    PALE: h(c.tint),
    LINE: mix(soft, ink, 0.08),
    MINT: mix(accent, 'FFFFFF', 0.45),
    DIM: mix(ink, 'FFFFFF', 0.6),
    FAINT: mix(ink, 'FFFFFF', 0.82),
    BEAM: h(c.series[2] || c.accent),
    BARS: c.series.map(h),
  };
}

/** The line added to the plan prompts. */
export const COLORS_RULE =
  '- "colors" is optional: {"ink": "#RRGGBB" (dark, for headings and dark backgrounds), "accent": "#RRGGBB", "soft": "#RRGGBB" (very light, for cards), ' +
  '"series": ["#RRGGBB", ...] (2 to 4 colours for charts and bars)}. Use it when the person asks for a look, mood or colours the named themes do not give; ' +
  'still set "theme" to the closest named one. A look inspired by something (a game, a brand, a festival, a season) is made with colours only: ' +
  'no names, characters, logos or slogans from it in the text.\n';
