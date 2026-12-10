// Light / dark theme (user request, 9 Dec 2026: a selector at the top; before, the look followed the system only).
// The choice is kept in localStorage per browser: 'light', 'dark', or nothing for "match the system". The effect is
// one class, `dark`, on <html>; index.css and App.css style everything from it, so there are no media queries left
// for colour. main.jsx applies the saved choice before the first render, so the page never flashes the wrong theme.
// The controls are in theme.jsx: ThemeSwitch in the header and ThemeChoice in Settings > Appearance. Both can be
// on screen at once, so the choice is shared: setting it tells every control that is listening.
import { useEffect, useState } from 'react'

const KEY = 'akanksha_ai_theme'

export const readTheme = () => {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch { return 'system' }
}

const systemDark = () => { try { return window.matchMedia('(prefers-color-scheme: dark)').matches } catch { return false } }

export function applyTheme(pref) {
  const dark = pref === 'dark' || (pref === 'system' && systemDark())
  document.documentElement.classList.toggle('dark', dark)
}

const listeners = new Set()

export function setTheme(pref) {
  const next = pref === 'light' || pref === 'dark' ? pref : 'system'
  try { if (next === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, next) } catch { /* the choice lasts this visit */ }
  applyTheme(next)
  listeners.forEach((tell) => tell(next))
}

export function useTheme() {
  const [pref, setPref] = useState(readTheme)
  useEffect(() => {
    listeners.add(setPref)
    return () => { listeners.delete(setPref) }
  }, [])
  // While the choice is "match the system", follow the system when it changes.
  useEffect(() => {
    if (pref !== 'system') return undefined
    let mq
    try { mq = window.matchMedia('(prefers-color-scheme: dark)') } catch { return undefined }
    const follow = () => applyTheme('system')
    mq.addEventListener('change', follow)
    return () => mq.removeEventListener('change', follow)
  }, [pref])
  return [pref, setTheme]
}
