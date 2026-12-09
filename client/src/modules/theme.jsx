// The light / system / dark controls (user request, 9 Dec 2026): ThemeSwitch is the small switch in the header,
// ThemeChoice the same choice with words, in Settings > Appearance. The theme itself is in theme.js.
import { useTheme } from './theme.js'

const OPTIONS = [
  { value: 'light', glyph: '☀', label: 'Light theme', name: 'Light', about: 'Always light' },
  { value: 'system', glyph: '◐', label: 'Match the system theme', name: 'Match my computer', about: 'Light or dark, as your computer is set' },
  { value: 'dark', glyph: '☾', label: 'Dark theme', name: 'Dark', about: 'Always dark' },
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

export function ThemeChoice() {
  const [pref, setPref] = useTheme()
  return (
    <div className="theme-cards" role="radiogroup" aria-label="Theme">
      {OPTIONS.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={pref === o.value} className={`theme-card ${pref === o.value ? 'on' : ''}`} onClick={() => setPref(o.value)}>
          <span className="theme-card-glyph" aria-hidden="true">{o.glyph}</span>
          <strong>{o.name}</strong>
          <span>{o.about}</span>
        </button>
      ))}
    </div>
  )
}
