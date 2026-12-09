import { useState } from 'react'
import ExportPanel from './exportPanel.jsx'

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

// Buttons under every finished answer. Each opens the panel (exportPanel.jsx) that shows the file before it is saved;
// Download and the Redesign chat are in the panel.
export default function ExportAction({ conversation, message, database, modelLabel }) {
  const [open, setOpen] = useState(null) // { kind, source }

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

  return (
    <>
      <button type="button" className="action-btn" onClick={() => show('docx')} title="See it as a Word document, change it, then download — also opens in Google Docs">⬇ Word / Docs</button>
      <button type="button" className="action-btn" onClick={() => show('xlsx')} title="See it as a spreadsheet, then download — also opens in Google Sheets">⬇ Excel / Sheets</button>
      <button type="button" className="action-btn" onClick={() => show('pptx')} title="Reads this answer and makes a short deck in a look that fits its subject — see it, change it, then download">⬇ Download as slides</button>
      <button type="button" className="action-btn" onClick={() => show('page')} title="Reads this answer, designs a small web page from it and keeps it in Artifacts — a snapshot, not live data">▤ Open as page</button>
      <button type="button" className="action-btn" onClick={() => show('page')} title="Make this answer one web page (.html) that opens in any browser">⬇ Page</button>
      <button type="button" className="action-btn" onClick={() => show('pdf')} title="See it as a PDF, then download">⬇ PDF</button>
      {open && <ExportPanel kind={open.kind} source={open.source} onClose={() => setOpen(null)} />}
    </>
  )
}
