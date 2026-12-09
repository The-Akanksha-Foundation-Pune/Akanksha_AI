// The light / system / dark switch in the header (user request, 9 Dec 2026). The theme itself is in theme.js.
import { useTheme } from './theme.js'

const OPTIONS = [
  { value: 'light', glyph: '☀', label: 'Light theme' },
  { value: 'system', glyph: '◐', label: 'Match the system theme' },
  { value: 'dark', glyph: '☾', label: 'Dark theme' },
]

export default function ThemeSwitch() {
  const [pref, setPref] = useTheme()
  return (
    <span className="theme-switch" role="radiogroup" aria-label="Theme">
      {OPTIONS.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={pref === o.value} className={`theme-opt ${pref === o.value ? 'on' : ''}`} title={o.label} aria-label={o.label} onClick={() => setPref(o.value)}>
          {o.glyph}
        </button>
      ))}
    </span>
  )
}
