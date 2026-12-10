import { useEffect, useState } from 'react'

const SKIP_TEXT = 'Use your best judgement and say what you assumed.'
const bare = (q) => String(q).replace(/[?:\s]+$/, '')

// True for the message the dialog sent back ("Question: answer" lines, or the skip sentence). The chat does not
// show it (user request, 9 Dec 2026): the person has just made those choices, and the answer says what was
// used. `prev` is the message before it; for a stored chat its questions are read back from the saved text.
// Something the person typed themselves in reply to the questions is still shown.
// eslint-disable-next-line react-refresh/only-export-components
export function isClarifyReply(prev, m) {
  if (m?.role !== 'user' || prev?.role !== 'assistant') return false
  const asked = prev.clarify?.questions?.map((q) => q.question)
    || (/To answer this I need a few details/.test(prev.content || '') ? [...prev.content.matchAll(/^- \*\*(.+?)\*\*/gm)].map((x) => x[1]) : null)
  if (!asked?.length) return false
  const text = String(m.content || '').trim()
  if (text === SKIP_TEXT) return true
  const lines = text.split('\n').filter((l) => l.trim())
  return lines.length > 0 && lines.every((l) => asked.some((q) => l.startsWith(`${bare(q)}: `)))
}

// Small dialog for the clarify module: Claude asks up to three short questions before it queries.
// The chosen answers go back as the user's next message, one "Question: answer" line each.
export default function ClarifyDialog({ questions, onSubmit, onClose }) {
  const [picked, setPicked] = useState({}) // question index -> option text, or a list of them when the question is multi
  const [other, setOther] = useState({}) // question index -> typed text

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // A multi question (academic year, assessment round, subject: user request, 9 Dec 2026) takes several choices,
  // and typed text is added to them instead of replacing them. Its catch-alls ("Overall") stand alone.
  const chosen = (i) => (Array.isArray(picked[i]) ? picked[i] : picked[i] ? [picked[i]] : [])
  const isOn = (q, i, o) => (q.multi ? chosen(i).includes(o) : picked[i] === o && !other[i]?.trim())
  const toggle = (q, i, o) => {
    if (!q.multi) { setPicked({ ...picked, [i]: o }); setOther({ ...other, [i]: '' }); return }
    const solo = (x) => (q.exclusive || []).includes(x)
    const now = chosen(i)
    let next
    if (now.includes(o)) next = now.filter((x) => x !== o)
    else if (solo(o)) next = [o]
    else next = [...now.filter((x) => !solo(x)), o]
    setPicked({ ...picked, [i]: q.options.filter((x) => next.includes(x)) }) // kept in the order shown
    if (solo(o)) setOther({ ...other, [i]: '' })
  }
  const answer = (i) => {
    const typed = other[i]?.trim() || ''
    if (!questions[i].multi) return typed || picked[i] || ''
    return [...chosen(i), ...(typed ? [typed] : [])].join(', ')
  }
  const complete = questions.every((_, i) => answer(i))

  const submit = (e) => {
    e.preventDefault()
    if (!complete) return
    onSubmit(questions.map((q, i) => `${bare(q.question)}: ${answer(i)}`).join('\n'))
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal clarify" onClick={(e) => e.stopPropagation()} onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="clarify-title">
        <div className="modal-head">
          <h2 id="clarify-title">A quick check first</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {questions.map((q, i) => (
          <fieldset key={i} className="clarify-q">
            <legend>{q.question}{q.multi && <span className="clarify-hint"> Choose one or more</span>}</legend>
            <div className="clarify-options">
              {q.options.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={`clarify-option ${isOn(q, i, o) ? 'on' : ''}`}
                  aria-pressed={isOn(q, i, o)}
                  onClick={() => toggle(q, i, o)}
                >{q.multi && isOn(q, i, o) ? '✓ ' : ''}{o}</button>
              ))}
            </div>
            <input
              type="text"
              className="clarify-other"
              placeholder="Something else"
              aria-label={`${q.question} Something else`}
              maxLength={80}
              value={other[i] || ''}
              onChange={(e) => {
                setOther({ ...other, [i]: e.target.value })
                // typed text cannot sit beside a catch-all such as "Overall"
                if (q.multi && e.target.value.trim()) setPicked({ ...picked, [i]: chosen(i).filter((x) => !(q.exclusive || []).includes(x)) })
              }}
            />
          </fieldset>
        ))}
        <div className="settings-actions">
          <button type="button" className="action-btn" onClick={() => onSubmit(SKIP_TEXT)}>Skip, use best guess</button>
          <button type="submit" className="action-btn primary" disabled={!complete}>Answer</button>
        </div>
      </form>
    </div>
  )
}
