import { useState } from 'react'
import ExportPanel from './exportPanel.jsx'
import Icon from './icons.jsx'
import { downloadStoredFile } from './files.jsx'

// Export downloads, made only when a button here is clicked (the model never creates files). For slides the
// server reads the answer in its context and picks the look itself (plan.js); suggestDeckTheme below is only the
// fallback it uses when that step is off or fails. Ids must stay in step with server THEMES.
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

// Buttons under every finished answer (icons, user request 9 Dec 2026). Each opens the panel (exportPanel.jsx) that
// shows the file before it is saved; Download and the Redesign chat are in the panel. A download from the panel is
// kept in My Files like before, and listed under the answer.
export default function ExportAction({ conversation, message, database, modelLabel, onMessageChange }) {
  const [open, setOpen] = useState(null) // { kind, source }
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const ctx = () => {
    const idx = conversation.messages.findIndex((m) => m.id === message.id)
    const question = [...conversation.messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.content || ''
    // the questions before this one, so the slide and page plans know what the chat was about
    const context = conversation.messages.slice(0, idx).filter((m) => m.role === 'user').map((m) => m.content).slice(-4, -1)
    return {
      title: conversation.title,
      question,
      context,
      markdown: message.content,
      coverage: message.extras?.coverage,
      database,
      model: modelLabel,
      messageId: message.id,
      conversationId: conversation.id,
    }
  }
  const show = (kind) => setOpen({ kind, source: ctx() })
  const kept = (file) => {
    onMessageChange?.({ files: [file, ...(message.files || []).filter((f) => !(f.format === file.format && (f.variant || '') === (file.variant || '')))] })
    setSaved(file.name || 'Saved to My Files')
  }

  // Icon buttons: the name is in the hover label and for screen readers, not on the button.
  const FILES = [
    { kind: 'docx', icon: 'word', label: 'Word / Docs', title: 'Word document: see it, change it, download it (also opens in Google Docs)' },
    { kind: 'xlsx', icon: 'excel', label: 'Excel / Sheets', title: 'Spreadsheet: see it, then download (also opens in Google Sheets)' },
    { kind: 'pptx', icon: 'slides', label: 'Slides', title: 'Slides: Prism reads the answer and plans a short deck; see it, change it, download it' },
    { kind: 'page', icon: 'page', label: 'Web page', title: 'Web page: Prism designs a page from the answer and keeps it in Artifacts' },
    { kind: 'pdf', icon: 'pdf', label: 'PDF', title: 'PDF: see it, change it, download it' },
  ]

  return (
    <>
      <span className="action-group" role="group" aria-label="Make a file from this answer">
        {FILES.map((f) => (
          <button key={f.kind} type="button" className="action-btn icon tip" onClick={() => show(f.kind)} aria-label={f.title} data-tip={f.label}>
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
      {open && <ExportPanel kind={open.kind} source={open.source} onClose={() => setOpen(null)} onKept={kept} />}
    </>
  )
}
