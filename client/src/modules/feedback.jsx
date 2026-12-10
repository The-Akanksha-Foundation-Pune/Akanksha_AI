import { useState } from 'react'

// Thumbs up / down on an answer. Up teaches the learned-queries module. Down first asks what was wrong (a few
// fixed reasons and the person's own words, both optional) and files a wrong-answer report that super admins
// review in Admin > Accuracy (user request, 9 Dec 2026).
const REASONS = [
  ['wrong_number', 'A figure is wrong'],
  ['wrong_data', 'It used the wrong data'],
  ['misunderstood', 'It misunderstood the question'],
  ['incomplete', 'Something is missing'],
  ['other', 'Something else'],
]

export default function FeedbackAction({ conversation, message, database, onMessageChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const current = message.feedback || 0

  const rate = async (rating, extra = {}) => {
    if (busy) return
    const idx = conversation.messages.findIndex((m) => m.id === message.id)
    const question = [...conversation.messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.content || ''
    const queries = (message.steps || [])
      .filter((s) => s.module === 'sql' && s.status === 'done' && s.ui?.sql)
      .map((s) => ({ sql: s.ui.sql, rowCount: s.ui.rowCount }))
    setBusy(true); setError('')
    try {
      const res = await fetch('/api/modules/learned/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: message.id, conversationId: conversation.id, database, question, rating, queries, answer: rating === 1 ? message.content : undefined, ...extra }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || `Feedback failed (${res.status})`)
      onMessageChange?.({ feedback: rating, learnedId: d.learnedId ?? message.learnedId ?? null })
      setAsking(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const sendDown = (e) => {
    e.preventDefault()
    rate(-1, { reason: reason || undefined, comment: comment.trim() || undefined })
  }

  return (
    <span className={`feedback ${asking ? 'asking' : ''}`}>
      <button type="button" className={`action-btn icon ${current === 1 ? 'on' : ''}`} onClick={() => rate(1)} disabled={busy} title="Correct answer. Remember how it was done.">👍</button>
      <button type="button" className={`action-btn icon ${current === -1 || asking ? 'on bad' : ''}`} onClick={() => setAsking(!asking)} disabled={busy} title="Wrong or unhelpful answer" aria-expanded={asking}>👎</button>
      {current === 1 && !asking && <span className="hint">{message.learnedId ? 'Saved as an example for future questions' : 'Thanks'}</span>}
      {current === -1 && !asking && <span className="hint">Thanks, this has been sent for review</span>}
      {error && <span className="error-text small">{error}</span>}
      {asking && (
        <form className="fb-ask" onSubmit={sendDown}>
          <div className="fb-ask-title">What was wrong?</div>
          <div className="fb-reasons" role="radiogroup" aria-label="What was wrong">
            {REASONS.map(([key, label]) => (
              <button key={key} type="button" role="radio" aria-checked={reason === key} className={`fb-chip ${reason === key ? 'on' : ''}`}
                onClick={() => setReason(reason === key ? '' : key)}>{label}</button>
            ))}
          </div>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} rows={2}
            placeholder="What should it have said? (optional; the right figure helps most)" aria-label="What should it have said" />
          <div className="fb-ask-actions">
            <button type="submit" className="action-btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
            <button type="button" className="type-btn" onClick={() => setAsking(false)} disabled={busy}>Cancel</button>
            <span className="muted small">The people who run Prism read these to fix it.</span>
          </div>
        </form>
      )}
    </span>
  )
}
