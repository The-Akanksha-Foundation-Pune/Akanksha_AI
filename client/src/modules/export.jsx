import { useEffect, useRef, useState } from 'react'

// Looks for the slides. Colours only; the layout and motion are the same in all. The names must match THEMES in
// server/src/modules/export/pptx.js; the swatch is that theme's dark colour, its accent and two of its bars.
const DECK_THEMES = [
  { id: 'prism', name: 'Prism', swatch: ['#3A3050', '#FFD08A', '#22B8CF', '#845EF7'] },
  { id: 'ocean', name: 'Ocean', swatch: ['#12355B', '#BFE0F5', '#2A9D8F', '#4EA8DE'] },
  { id: 'forest', name: 'Forest', swatch: ['#1F3D2B', '#CFE3B4', '#81B29A', '#E07A5F'] },
  { id: 'berry', name: 'Berry', swatch: ['#5A1F3D', '#F5C6D6', '#B56576', '#F6BD60'] },
  { id: 'slate', name: 'Slate', swatch: ['#2B2F36', '#D9DEE7', '#3B82F6', '#94A3B8'] },
]
const THEME_KEY = 'akanksha_ai_deck_theme' // the look this person last chose; Prism until they choose another
const savedTheme = () => { try { const t = localStorage.getItem(THEME_KEY); return DECK_THEMES.some((x) => x.id === t) ? t : 'prism' } catch { return 'prism' } }

// "Download as Word" and "Download as slides" for a finished answer. Both call the export module on the server.
export default function ExportAction({ conversation, message, database, modelLabel }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [theme, setTheme] = useState(savedTheme)
  const [picking, setPicking] = useState(false) // the theme list is open
  const pickerRef = useRef(null)
  useEffect(() => {
    if (!picking) return undefined
    const close = (e) => { if (e.key === 'Escape' || (e.type === 'mousedown' && !pickerRef.current?.contains(e.target))) setPicking(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [picking])
  const choose = (id) => {
    setTheme(id); setPicking(false)
    try { localStorage.setItem(THEME_KEY, id) } catch { /* the choice just is not remembered */ }
    download('pptx', id)
  }

  // kind: 'docx' (Word) or 'pptx' (slides: the question, then a slide per section, tables on their own slides)
  const download = async (kind = 'docx', deckTheme = theme) => {
    const idx = conversation.messages.findIndex((m) => m.id === message.id)
    const question = [...conversation.messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.content || ''
    setBusy(kind); setError('')
    try {
      const res = await fetch(`/api/modules/export/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'pptx'
          ? { title: conversation.title, question, markdown: message.content, coverage: message.extras?.coverage, theme: deckTheme }
          : { title: conversation.title, question, markdown: message.content, database, model: modelLabel }),
      })
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || `Export failed (${res.status})`) }
      const blob = await res.blob()
      const name = res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || `report.${kind}`
      const url = URL.createObjectURL(blob)
      const link = Object.assign(document.createElement('a'), { href: url, download: name })
      document.body.appendChild(link); link.click(); link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className="action-btn" onClick={() => download('docx')} disabled={!!busy} title="Download this answer as a Word document">
        {busy === 'docx' ? 'Preparing…' : '⬇ Download as Word'}
      </button>
      <span className="deck-btn" ref={pickerRef}>
        <button type="button" className="action-btn" onClick={() => download('pptx')} disabled={!!busy} title={`Download this answer as PowerPoint slides in the ${DECK_THEMES.find((t) => t.id === theme)?.name} look: the question, a slide for each part of the answer, and each table on its own slide`}>
          {busy === 'pptx' ? 'Preparing…' : '⬇ Download as slides'}
        </button>
        <button type="button" className="action-btn deck-more" onClick={() => setPicking((o) => !o)} disabled={!!busy} aria-haspopup="menu" aria-expanded={picking} aria-label="Choose a look for the slides" title="Choose a look for the slides">▾</button>
        {picking && (
          <div className="deck-menu" role="menu">
            <div className="deck-menu-head">Look of the slides</div>
            {DECK_THEMES.map((t) => (
              <button key={t.id} type="button" role="menuitemradio" aria-checked={t.id === theme} className={`deck-theme ${t.id === theme ? 'on' : ''}`} onClick={() => choose(t.id)}>
                <span className="deck-swatch">{t.swatch.map((c) => <i key={c} style={{ background: c }} />)}</span>
                <span>{t.name}</span>
                {t.id === 'prism' && <em>default</em>}
              </button>
            ))}
            <div className="deck-menu-foot">Choosing a look downloads the slides in it and remembers it for next time.</div>
          </div>
        )}
      </span>
      {error && <span className="error-text small">{error}</span>}
    </>
  )
}
