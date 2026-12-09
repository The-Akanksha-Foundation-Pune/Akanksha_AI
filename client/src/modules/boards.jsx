import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import Icon from './icons.jsx'
import { Avatar } from './auth.jsx'
import { CoverageStrip } from './coverage.jsx'
import ExpandableTable from './expandTable.jsx'

// Team board (user request, 29 Nov 2026). PinAction is the button under an answer; BoardPage lists what
// people have pinned. The server only returns pins whose data the viewer may see. "Ask again" sends the
// question as the viewer's own, so the new answer uses today's records and the viewer's access.

export function PinAction({ message, onMessageChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (String(message.id).startsWith('asking')) return null
  const pin = async () => {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/modules/boards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messageId: message.id }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `Could not pin (${r.status})`)
      onMessageChange?.({ pinned: true })
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <>
      <button type="button" className={`action-btn icon tip ${message.pinned ? 'on' : ''} ${busy ? 'busy' : ''}`} onClick={pin} disabled={busy || message.pinned} aria-label={message.pinned ? 'On the team board' : 'Pin to team board: colleagues who can see this data can read it and ask it again'} data-tip={message.pinned ? 'On the team board' : busy ? 'Pinning…' : 'Pin to team board'}>
        <Icon name={message.pinned ? 'pinned' : 'pin'} />
      </button>
      {error && <span className="error-text small">{error}</span>}
    </>
  )
}

const when = (at) => new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

function Pin({ pin, onAsk, onRemoved }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const remove = async () => {
    setBusy(true)
    const r = await fetch(`/api/modules/boards/${pin.id}`, { method: 'DELETE' }).catch(() => null)
    setBusy(false)
    if (r?.ok) onRemoved(pin.id)
  }
  return (
    <article className="pin">
      <header className="pin-head">
        <Avatar user={{ name: pin.by.name, picture: pin.by.picture }} />
        <span className="pin-by"><b>{pin.by.name}</b>{pin.by.team ? ` · ${pin.by.team}` : ''}<em>{when(pin.at)}</em></span>
      </header>
      <h2 className="pin-question">{pin.question}</h2>
      <div className={`pin-answer bubble ${open ? 'open' : ''}`}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ExpandableTable }}>{pin.answer}</ReactMarkdown>
      </div>
      <CoverageStrip coverage={pin.extras?.coverage} />
      <div className="pin-foot">
        <button type="button" className="action-btn" onClick={() => setOpen((o) => !o)}>{open ? 'Show less' : 'Show all'}</button>
        <button type="button" className="action-btn primary" onClick={() => onAsk(pin.question)} title="Ask Prism this question again now, with today's records">Ask again</button>
        {pin.canRemove && <button type="button" className="action-btn" onClick={remove} disabled={busy}>{pin.mine ? 'Unpin' : 'Remove'}</button>}
      </div>
    </article>
  )
}

export default function BoardPage({ onAsk, onClose }) {
  const [pins, setPins] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    fetch('/api/modules/boards').then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!live) return
      if (!r.ok) setError(d.error || 'Could not load the board')
      else setPins(d.pins || [])
    }).catch(() => live && setError('Could not load the board'))
    return () => { live = false }
  }, [])
  return (
    <div className="guide-page board-page">
      <div className="guide-head">
        <div>
          <h1>Team board</h1>
          <p className="guide-lead">Answers that colleagues chose to share. Each one shows what the records said on the day it was pinned; use Ask again for today's figures. You only see answers from data you have access to.</p>
        </div>
        <button type="button" className="action-btn" onClick={onClose}>Back to chat</button>
      </div>
      {error && <div className="error-text">{error}</div>}
      {pins && pins.length === 0 && <div className="guide-card wide"><p className="guide-about">Nothing is pinned yet. Under any answer in a chat, choose "Pin to team board" to put it here.</p></div>}
      <div className="board-grid">
        {(pins || []).map((p) => <Pin key={p.id} pin={p} onAsk={onAsk} onRemoved={(id) => setPins((list) => list.filter((x) => x.id !== id))} />)}
      </div>
    </div>
  )
}
