import { useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import Icon from './icons.jsx'
import { Avatar } from './auth.jsx'
import { CoverageStrip } from './coverage.jsx'
import ExpandableTable from './expandTable.jsx'
import SharePicker from './share.jsx'
import GroupsManager from './groups.jsx'

// Team board (user request, 29 Nov 2026). PinAction is the button under an answer; BoardPage lists what
// people have pinned. The server only returns pins whose data the viewer may see. "Ask again" sends the
// question as the viewer's own, so the new answer uses today's records and the viewer's access.
//
// Audiences and whole chats (user request, 9 Dec 2026): the pin button asks who to share with (everyone, or
// one of the person's groups); ShareChatButton in the chat header shares the whole chat the same way; the
// board has Answers and Chats, a chip per group, and the Groups page (groups.jsx).

const post = (path, body, method = 'POST') => fetch('/api/modules/boards' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })

export function PinAction({ message, onMessageChange }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const close = useCallback(() => setOpen(false), [])
  if (String(message.id).startsWith('asking')) return null
  const pin = async (to) => {
    setOpen(false); setBusy(true); setError('')
    try {
      const r = await post('', { messageId: message.id, ...to })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `Could not share (${r.status})`)
      onMessageChange?.({ pinned: true, pinId: d.id, pinnedTo: d.pinnedTo || 'Everyone' })
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const unpin = async () => {
    setOpen(false); setBusy(true); setError('')
    try {
      const r = await post(`/${message.pinId}`, null, 'DELETE')
      if (!r.ok) throw new Error('Could not take it off the board')
      onMessageChange?.({ pinned: false, pinId: undefined, pinnedTo: undefined })
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const where = message.pinned ? `On the team board · ${message.pinnedTo || 'Everyone'}` : 'Share on the team board'
  return (
    <>
      <span className="share-wrap">
        <button type="button" className={`action-btn icon ${open ? '' : 'tip'} ${message.pinned ? 'on' : ''} ${busy ? 'busy' : ''}`} onClick={() => setOpen((o) => !o)} disabled={busy} aria-haspopup="menu" aria-expanded={open} aria-label={message.pinned ? `${where}. Change who sees it` : 'Share on the team board: choose everyone or one of your groups. Only colleagues who can see this data can read it'} data-tip={busy ? 'Sharing…' : where}>
          <Icon name={message.pinned ? 'pinned' : 'pin'} />
        </button>
        {open && <SharePicker up title="Share this answer with" currentName={message.pinned ? (message.pinnedTo || 'Everyone') : null} onPick={pin} onStop={message.pinned && message.pinId ? unpin : null} stopLabel="Take it off the board" onClose={close} />}
      </span>
      {error && <span className="error-text small">{error}</span>}
    </>
  )
}

// The Share button in the chat header: the whole chat, read-only, for everyone or one group.
export function ShareChatButton({ conversation }) {
  const id = conversation && !conversation.local ? conversation.id : null
  const has = !!id && ((conversation.messages || []).some((m) => m.role === 'assistant' && !m.pending && m.content) || conversation.messageCount > 1)
  const [shared, setShared] = useState(null)
  const [off, setOff] = useState(false)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    setShared(null); setError(''); setOpen(false)
    if (!id) return undefined
    let live = true
    fetch(`/api/modules/boards/chats/for/${encodeURIComponent(id)}`).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!live) return
      if (r.status === 503) setOff(true)
      else if (r.ok) setShared(d.shared || null)
    }).catch(() => {})
    return () => { live = false }
  }, [id])
  if (!has || off) return null
  const share = async (to) => {
    setOpen(false); setBusy(true); setError('')
    try {
      const r = await post('/chats', { conversationId: id, ...to })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `Could not share (${r.status})`)
      setShared(d.shared)
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const stop = async () => {
    setOpen(false); setBusy(true); setError('')
    try {
      const r = await post(`/chats/${shared.id}`, null, 'DELETE')
      if (!r.ok) throw new Error('Could not stop sharing')
      setShared(null)
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const name = shared ? (shared.audience.kind === 'group' ? shared.audience.name : 'Everyone') : null
  return (
    <span className="share-wrap">
      <button type="button" className={`share-chat ${shared ? 'on' : ''}`} onClick={() => setOpen((o) => !o)} disabled={busy} aria-haspopup="menu" aria-expanded={open} title={shared ? `This chat is shared with ${name}. Click to change or stop.` : 'Share this whole chat on the team board, with everyone or one of your groups'}>
        <Icon name="share" /><span>{shared ? `Shared · ${name}` : 'Share'}</span>
      </button>
      {open && <SharePicker title="Share this chat with" currentName={name} onPick={share} onStop={shared ? stop : null} stopLabel="Stop sharing this chat" onClose={close} />}
      {error && <span className="error-text small share-error">{error}</span>}
    </span>
  )
}

const when = (at) => new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

const AudienceTag = ({ audience }) => (
  <span className={`audience-tag ${audience?.kind === 'group' ? 'group' : ''}`} title={audience?.kind === 'group' ? 'Only this group can see it' : 'Everyone who may see this data can see it'}>
    {audience?.kind === 'group' ? audience.name : 'Everyone'}
  </span>
)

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
        <AudienceTag audience={pin.audience} />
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

function SharedChatCard({ chat, onOpen, onRemoved }) {
  const [busy, setBusy] = useState(false)
  const stop = async () => {
    setBusy(true)
    const r = await fetch(`/api/modules/boards/chats/${chat.id}`, { method: 'DELETE' }).catch(() => null)
    setBusy(false)
    if (r?.ok) onRemoved(chat.id)
  }
  return (
    <article className="pin">
      <header className="pin-head">
        <Avatar user={{ name: chat.by.name, picture: chat.by.picture }} />
        <span className="pin-by"><b>{chat.by.name}</b>{chat.by.team ? ` · ${chat.by.team}` : ''}<em>{when(chat.at)}</em></span>
        <AudienceTag audience={chat.audience} />
      </header>
      <h2 className="pin-question">{chat.title}</h2>
      <div className="pin-foot">
        <button type="button" className="action-btn primary" onClick={() => onOpen(chat.id)}>Open chat</button>
        {chat.canRemove && <button type="button" className="action-btn" onClick={stop} disabled={busy}>Stop sharing</button>}
      </div>
    </article>
  )
}

// A shared chat, read-only. Answers that use data the viewer may not see come back as a placeholder.
function SharedChatView({ id, onBack, onAsk }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    fetch(`/api/modules/boards/chats/${id}`).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!live) return
      if (!r.ok) setError(d.error || 'Could not open this chat')
      else setData(d)
    }).catch(() => live && setError('Could not open this chat'))
    return () => { live = false }
  }, [id])
  return (
    <>
      <div className="guide-head">
        <div>
          <h1>{data?.chat.title || 'Shared chat'}</h1>
          {data && <p className="guide-lead">Shared by {data.chat.mine ? 'you' : data.chat.by.name} on {when(data.chat.at)} with {data.chat.audience.kind === 'group' ? `the group ${data.chat.audience.name}` : 'everyone'}. You can read it but not add to it; use Ask again to put a question to Prism yourself.</p>}
        </div>
        <button type="button" className="action-btn" onClick={onBack}>Back to the board</button>
      </div>
      {error && <div className="error-text">{error}</div>}
      {data && data.hidden > 0 && <div className="cached-note">{data.hidden === 1 ? 'One answer in this chat uses' : `${data.hidden} answers in this chat use`} data you do not have access to, and {data.hidden === 1 ? 'is' : 'are'} not shown.</div>}
      {data && (
        <div className="shared-view">
          {data.messages.map((m) => m.role === 'user' ? (
            <div key={m.id} className="msg user">
              <div className="bubble">
                {m.choice && <span className="shared-choice">Chosen when Prism asked for details</span>}
                <div className="prompt-text">{String(m.content).trim()}</div>
                {!m.choice && <button type="button" className="link-btn" onClick={() => onAsk(m.content)} title="Ask Prism this question yourself, with today's records">Ask again</button>}
              </div>
            </div>
          ) : (
            <div key={m.id} className="msg assistant">
              <div className="avatar">AI</div>
              <div className="bubble">
                {m.hidden
                  ? <p className="muted">This answer uses data you do not have access to.</p>
                  : <><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ExpandableTable }}>{m.content}</ReactMarkdown><CoverageStrip coverage={m.extras?.coverage} /></>}
              </div>
            </div>
          ))}
          {data.messages.length === 0 && <p className="muted">There is nothing in this chat that you can see.</p>}
        </div>
      )}
    </>
  )
}

export default function BoardPage({ user, onAsk, onClose }) {
  const [pins, setPins] = useState(null)
  const [chats, setChats] = useState(null)
  const [groups, setGroups] = useState([])
  const [groupsOn, setGroupsOn] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('answers')
  const [filter, setFilter] = useState('any') // 'any' | 'all' (shared with everyone) | a group id
  const [view, setView] = useState('board') // 'board' | 'groups' | { chat: id }
  const load = useCallback(() => {
    fetch('/api/modules/boards').then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) setError(d.error || 'Could not load the board')
      else { setPins(d.pins || []); setGroups(d.groups || []); setGroupsOn(!!d.groupsOn) }
    }).catch(() => setError('Could not load the board'))
    fetch('/api/modules/boards/chats').then(async (r) => {
      const d = await r.json().catch(() => ({}))
      setChats(r.ok ? d.chats || [] : [])
    }).catch(() => setChats([]))
  }, [])
  useEffect(() => { load() }, [load])
  // A group that was removed while its chip was chosen
  useEffect(() => { if (typeof filter === 'number' && !groups.some((g) => g.id === filter)) setFilter('any') }, [groups, filter])

  if (view === 'groups') return <div className="guide-page board-page"><GroupsManager me={user?.id} onBack={() => { setView('board'); load() }} /></div>
  if (view?.chat) return <div className="guide-page board-page"><SharedChatView id={view.chat} onBack={() => setView('board')} onAsk={onAsk} /></div>

  const fits = (x) => filter === 'any' || (filter === 'all' ? x.audience?.kind !== 'group' : x.audience?.kind === 'group' && x.audience.id === filter)
  const shownPins = (pins || []).filter(fits)
  const shownChats = (chats || []).filter(fits)
  return (
    <div className="guide-page board-page">
      <div className="guide-head">
        <div>
          <h1>Team board</h1>
          <p className="guide-lead">Answers and chats that colleagues chose to share, with everyone or with one group. Each answer shows what the records said on the day it was shared; use Ask again for today's figures. You only see what comes from data you have access to.</p>
        </div>
        <div className="guide-head-actions">
          {groupsOn && <button type="button" className="action-btn" onClick={() => setView('groups')}>Groups</button>}
          <button type="button" className="action-btn" onClick={onClose}>Back to chat</button>
        </div>
      </div>
      {/* Before migration 016 there are no groups and no shared chats: the board is the plain list it was. */}
      {groupsOn && <div className="board-tools">
        <div className="board-tabs" role="tablist" aria-label="What to show">
          <button type="button" role="tab" aria-selected={tab === 'answers'} className={`board-tab ${tab === 'answers' ? 'on' : ''}`} onClick={() => setTab('answers')}>Answers{pins ? ` (${shownPins.length})` : ''}</button>
          <button type="button" role="tab" aria-selected={tab === 'chats'} className={`board-tab ${tab === 'chats' ? 'on' : ''}`} onClick={() => setTab('chats')}>Chats{chats ? ` (${shownChats.length})` : ''}</button>
        </div>
        <div className="board-chips" role="group" aria-label="Shared with">
          <button type="button" className={`board-chip ${filter === 'any' ? 'on' : ''}`} aria-pressed={filter === 'any'} onClick={() => setFilter('any')}>All</button>
          <button type="button" className={`board-chip ${filter === 'all' ? 'on' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Everyone</button>
          {groups.map((g) => <button key={g.id} type="button" className={`board-chip ${filter === g.id ? 'on' : ''}`} aria-pressed={filter === g.id} onClick={() => setFilter(g.id)}>{g.name}</button>)}
        </div>
      </div>}
      {error && <div className="error-text">{error}</div>}
      {tab === 'answers' && pins && shownPins.length === 0 && <div className="guide-card wide"><p className="guide-about">{pins.length ? 'Nothing has been shared here yet.' : 'Nothing is pinned yet. Under any answer in a chat, use the pin button to share it here, with everyone or with one of your groups.'}</p></div>}
      {tab === 'chats' && chats && shownChats.length === 0 && <div className="guide-card wide"><p className="guide-about">No chat has been shared here yet. Open one of your chats and use Share at the top to put the whole chat here.</p></div>}
      <div className="board-grid">
        {tab === 'answers' && shownPins.map((p) => <Pin key={p.id} pin={p} onAsk={onAsk} onRemoved={(id) => setPins((list) => list.filter((x) => x.id !== id))} />)}
        {tab === 'chats' && shownChats.map((c) => <SharedChatCard key={c.id} chat={c} onOpen={(id) => setView({ chat: id })} onRemoved={(id) => setChats((list) => list.filter((x) => x.id !== id))} />)}
      </div>
    </div>
  )
}
