import { useState } from 'react'
import Icon from './icons.jsx'
import { downloadStoredFile } from './files.jsx'

// Export downloads. Slide colour themes still exist server-side (pptx.js THEMES); the app picks one
// from the answer content — no manual theme menu. Ids must stay in step with server THEMES.
export const DECK_THEMES = [
  { id: 'prism', name: 'Prism', swatch: ['#3A3050', '#FFD08A', '#22B8CF', '#845EF7'] },
  { id: 'ocean', name: 'Ocean', swatch: ['#12355B', '#BFE0F5', '#2A9D8F', '#4EA8DE'] },
  { id: 'forest', name: 'Forest', swatch: ['#1F3D2B', '#CFE3B4', '#81B29A', '#E07A5F'] },
  { id: 'berry', name: 'Berry', swatch: ['#5A1F3D', '#F5C6D6', '#B56576', '#F6BD60'] },
  { id: 'slate', name: 'Slate', swatch: ['#2B2F36', '#D9DEE7', '#3B82F6', '#94A3B8'] },
]

/** Pick a slide look from what the answer is about (no user menu). */
export function suggestDeckTheme({ title = '', question = '', markdown = '', database = '' } = {}) {
  const text = `${title}\n${question}\n${String(markdown).slice(0, 4000)}\n${database}`.toLowerCase()
  const hits = (re) => (text.match(re) || []).length
  const ranked = [
    ['forest', hits(/\b(raz|reading|literacy|comprehension|fluency|level assessed|assessment round|jr\.?\s*kg|sr\.?\s*kg|grade [1-8])\b/g)],
    ['ocean', hits(/\b(visit|helpdesk|ticket|tether|device issue|wifi|laptop|it visit)\b/g)],
    ['berry', hits(/\b(alumni|college|internship|graduate|mentoring|career outcome)\b/g)],
    ['slate', hits(/\b(staff|employee|attrition|relieving|finance|invoice|payroll|consultant|cost centre|headcount)\b/g)],
  ].sort((a, b) => b[1] - a[1])
  if (ranked[0][1] > 0) return ranked[0][0]
  return 'prism'
}

export const savedTheme = () => 'prism' // kept for older imports; content pick is used instead

const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''))

// Shared by the under-answer buttons and the create_* file cards.
export async function downloadExport({
  kind = 'docx',
  title,
  question,
  markdown,
  coverage,
  database,
  model,
  theme,
  conversationId,
  messageId,
}) {
  const deckTheme = theme || suggestDeckTheme({ title, question, markdown, database })
  const res = await fetch(`/api/modules/export/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(kind === 'pptx'
        ? { title, question, markdown, coverage, theme: deckTheme }
        : { title, question, markdown, database, model }),
      ...(isUuid(conversationId) ? { conversationId } : {}),
      ...(isUuid(messageId) ? { messageId } : {}),
    }),
  })
  if (!res.ok) {
    const e = await res.json().catch(() => ({}))
    throw new Error(e.error || `Export failed (${res.status})`)
  }
  const keptId = res.headers.get('X-Prism-File-Id')
  const file = keptId ? {
    id: keptId,
    name: decodeURIComponent(res.headers.get('X-Prism-File-Name') || ''),
    format: res.headers.get('X-Prism-File-Format') || kind,
    variant: res.headers.get('X-Prism-File-Variant') || (kind === 'pptx' ? deckTheme : ''),
    status: 'downloaded',
  } : null
  const blob = await res.blob()
  const fallbackExt = { docx: 'docx', pptx: 'pptx', xlsx: 'xlsx', pdf: 'pdf' }[kind] || kind
  const name = res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || `report.${fallbackExt}`
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return { deckTheme, file }
}

// Download buttons under every finished answer.
export default function ExportAction({ conversation, message, database, modelLabel, onMessageChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const ctx = () => {
    const idx = conversation.messages.findIndex((m) => m.id === message.id)
    const question = [...conversation.messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.content || ''
    return {
      title: conversation.title,
      question,
      markdown: message.content,
      coverage: message.extras?.coverage,
      database,
      model: modelLabel,
      conversationId: conversation?.id,
      messageId: message?.id,
    }
  }

  const download = async (kind = 'docx') => {
    setBusy(kind); setError('')
    try {
      const { file } = await downloadExport({ kind, ...ctx() })
      if (file) {
        onMessageChange?.({ files: [file, ...(message.files || []).filter((f) => !(f.format === file.format && (f.variant || '') === (file.variant || '')))] })
        setSaved(file.name || 'Saved to My Files')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const slideTheme = suggestDeckTheme(ctx())
  const slideName = DECK_THEMES.find((t) => t.id === slideTheme)?.name || 'Prism'

  // Icon buttons: the name is in the hover label and for screen readers, not on the button.
  const FILES = [
    { kind: 'docx', icon: 'word', label: 'Word / Docs', title: 'Download as Word (also opens in Google Docs)' },
    { kind: 'xlsx', icon: 'excel', label: 'Excel / Sheets', title: 'Download as Excel (also opens in Google Sheets)' },
    { kind: 'pptx', icon: 'slides', label: 'Slides', title: `Download as slides, ${slideName} look (opens in PowerPoint and Google Slides)` },
    { kind: 'pdf', icon: 'pdf', label: 'PDF', title: 'Download as PDF' },
  ]

  return (
    <>
      <span className="action-group" role="group" aria-label="Download this answer">
        {FILES.map((f) => (
          <button key={f.kind} type="button" className={`action-btn icon tip ${busy === f.kind ? 'busy' : ''}`} onClick={() => download(f.kind)} disabled={!!busy} aria-label={f.title} data-tip={busy === f.kind ? 'Preparing…' : f.label}>
            <Icon name={f.icon} />
          </button>
        ))}
      </span>
      {error && <span className="error-text small">{error}</span>}
      {saved && <span className="cached-note">Saved to My Files as {saved}.</span>}
      {(message.files || []).length > 0 && (
        <span className="answer-files">
          {(message.files || []).map((f) => (
            <button key={f.id} type="button" className="action-btn" title="Download the copy kept in My Files" onClick={() => downloadStoredFile(f.id, f.name).catch((err) => setError(err.message))}>
              {f.name || f.format}
            </button>
          ))}
        </span>
      )}
    </>
  )
}
