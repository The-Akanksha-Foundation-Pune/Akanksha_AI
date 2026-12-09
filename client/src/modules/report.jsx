// Download cards for files prepared mid-chat (create_excel / create_docs / create_slides / create_pdf).
// Slide look is chosen from the content (suggestDeckTheme) — no theme menu.
import { useState } from 'react'
import { DECK_THEMES, downloadExport, suggestDeckTheme } from './export.jsx'

function wants(format, kind) {
  if (format === 'both') return kind === 'docx' || kind === 'pptx'
  if (!format || format === 'docx') return kind === 'docx'
  return format === kind
}

function formatLabel(format) {
  return ({ docx: 'Word / Docs', xlsx: 'Excel / Sheets', pptx: 'Slides', pdf: 'PDF', both: 'Word & slides' })[format] || 'File'
}

function FileCard({ report, question, coverage, database, modelLabel, conversationTitle, conversationId, messageId }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!report?.markdown) return null
  const title = report.title || conversationTitle || 'Prism report'
  const slideTheme = suggestDeckTheme({ title, question, markdown: report.markdown, database })
  const slideName = DECK_THEMES.find((t) => t.id === slideTheme)?.name || 'Prism'

  const download = async (kind) => {
    setBusy(kind); setError('')
    try {
      await downloadExport({
        kind,
        title,
        question,
        markdown: report.markdown,
        coverage,
        database,
        model: modelLabel,
        theme: kind === 'pptx' ? slideTheme : undefined,
        conversationId,
        messageId,
      })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="report-card">
      <div className="report-head">
        <div className="report-title"><b>{formatLabel(report.format)} ready</b>{title ? ` · ${title}` : ''}</div>
        {report.note ? <div className="report-note">{report.note}</div> : null}
        <div className="report-note">Upload to Google Drive or open with Docs / Sheets / Slides if you use those.</div>
      </div>
      <div className="report-actions">
        {wants(report.format, 'docx') && (
          <button type="button" className="action-btn primary" onClick={() => download('docx')} disabled={!!busy} title="Word — also opens in Google Docs">
            {busy === 'docx' ? 'Preparing…' : '⬇ Word / Docs'}
          </button>
        )}
        {wants(report.format, 'xlsx') && (
          <button type="button" className="action-btn primary" onClick={() => download('xlsx')} disabled={!!busy} title="Excel — also opens in Google Sheets">
            {busy === 'xlsx' ? 'Preparing…' : '⬇ Excel / Sheets'}
          </button>
        )}
        {wants(report.format, 'pptx') && (
          <button type="button" className="action-btn primary" onClick={() => download('pptx')} disabled={!!busy} title={`Slides in the ${slideName} look (chosen from this content)`}>
            {busy === 'pptx' ? 'Preparing…' : '⬇ Download as slides'}
          </button>
        )}
        {wants(report.format, 'pdf') && (
          <button type="button" className="action-btn primary" onClick={() => download('pdf')} disabled={!!busy} title="PDF">
            {busy === 'pdf' ? 'Preparing…' : '⬇ PDF'}
          </button>
        )}
      </div>
      {error && <div className="error-text small">{error}</div>}
    </div>
  )
}

export default function ReportBlock({ conversation, message, database, modelLabel }) {
  const reports = Array.isArray(message.extras?.reports) && message.extras.reports.length
    ? message.extras.reports
    : (message.extras?.report ? [message.extras.report] : [])
  if (message.pending || !reports.length) return null

  const idx = conversation.messages.findIndex((m) => m.id === message.id)
  const question = [...conversation.messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.content || ''

  return (
    <>
      {reports.map((report, i) => (
        <FileCard
          key={report.id || `${report.format}-${i}`}
          report={report}
          question={question}
          coverage={message.extras?.coverage}
          database={database}
          modelLabel={modelLabel}
          conversationTitle={conversation.title}
          conversationId={conversation.id}
          messageId={message.id}
        />
      ))}
    </>
  )
}
