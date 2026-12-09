import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Avatar } from './auth.jsx'

// Who is online, and chat between colleagues (user request, 24 Nov 2026; modelled on Alumni Connect).
// The header shows the people who have Prism open right now: up to MAX_FACES faces, then a "+N" button that
// opens the full list. Clicking a face opens a conversation with that person. There is no socket: the app
// reports in every BEAT_MS and an open conversation checks for new messages every CHAT_MS.
//
// Groups (user request, 9 Dec 2026): the groups a person made or was added to in Settings > Groups are listed
// at the top of the chat list, and a group's conversation is the same panel with the sender's name on each
// message. A conversation is named by { id, group }: a person's id and a group's id can be the same number.
const MAX_FACES = 5
const BEAT_MS = 20_000
const LIST_MS = 8_000
const CHAT_MS = 3_000
const MAX_MESSAGE = 2000
const TOAST_MS = 7_000

// Background requests: a failure here must never interrupt someone who is asking a question.
async function call(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api/modules/people' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  let d = {}
  try { d = await r.json() } catch { d = {} }
  if (!r.ok) { const e = new Error(d.error || `Request failed (${r.status})`); e.status = r.status; e.unavailable = !!d.unavailable; throw e }
  return d
}

// Tab closed: tell the server now, so the face goes at once. sendBeacon is not fetch, so it needs the app's
// base path itself (see main.jsx).
function leave() {
  try { navigator.sendBeacon(`${import.meta.env.BASE_URL}api/modules/people/presence/leave`) } catch { /* the server times the person out instead */ }
}

const sameDay = (a, b) => a.toDateString() === b.toDateString()
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
function dayOf(iso) {
  const d = new Date(iso), now = new Date()
  if (sameDay(d, now)) return 'Today'
  if (sameDay(d, new Date(now.getTime() - 864e5))) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}
const whenOf = (iso) => (dayOf(iso) === 'Today' ? timeOf(iso) : dayOf(iso))

// Reports "I am here" and keeps the list of who else is online and the unread counts.
function usePresence() {
  const [online, setOnline] = useState([])
  const [unread, setUnread] = useState([])
  const [groupUnread, setGroupUnread] = useState([])
  const [available, setAvailable] = useState(true)
  const stopped = useRef(false)

  const beat = useCallback(async () => {
    if (stopped.current) return
    try {
      const d = await call('/presence', { method: 'POST' })
      setOnline(d.online || []); setUnread(d.unread || []); setGroupUnread(d.groups || [])
    } catch (err) {
      // Not set up, signed out, or access removed: stop asking. Anything else is retried on the next beat.
      if (err.unavailable || err.status === 401 || err.status === 403) { stopped.current = true; if (err.unavailable) setAvailable(false); setOnline([]) }
    }
  }, [])

  useEffect(() => {
    beat()
    const timer = setInterval(beat, BEAT_MS)
    const onVisible = () => document.visibilityState === 'visible' && beat()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onVisible)
    window.addEventListener('pagehide', leave)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onVisible)
      window.removeEventListener('pagehide', leave)
    }
  }, [beat])

  const markRead = useCallback((id, group) => (group ? setGroupUnread : setUnread)((list) => (list.some((u) => u.id === id) ? list.filter((u) => u.id !== id) : list)), [])
  return { online, unread, groupUnread, available, markRead }
}

function Face({ person, size }) {
  return <span className="face" style={size ? { '--face': `${size}px` } : undefined}><Avatar user={person} />{person.online && <i className="face-dot" aria-hidden="true" />}</span>
}

// A group has no picture: its initials in a rounded square, so it does not read as a person.
function GroupFace({ name, size }) {
  const initials = String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  return <span className="face group-face" style={size ? { '--face': `${size}px` } : undefined}><span className="avatar initials" aria-hidden="true">{initials}</span></span>
}

// Faces of the people online in the header ("+N" for the rest), and the chat bubble that floats at the bottom
// right with the unread count. The panel and the new-message notice open above the bubble.
export default function OnlinePeople() {
  const { online, unread, groupUnread, available, markRead } = usePresence()
  const [panel, setPanel] = useState(null) // null: closed. { id: null }: the list. { id, group }: one conversation.
  const [toast, setToast] = useState(null)
  const known = useRef(new Map()) // conversation -> newest unread message already announced
  const openId = panel?.id ?? null
  const openKey = openId ? `${panel.group ? 'g' : 'p'}${openId}` : null
  // People and groups in one list, each with a key that tells them apart.
  const waiting = useMemo(() => [
    ...unread.map((u) => ({ ...u, key: `p${u.id}` })),
    ...groupUnread.map((g) => ({ ...g, key: `g${g.id}`, group: true })),
  ], [unread, groupUnread])

  // A message arrived while its conversation is not on screen: say so once.
  useEffect(() => {
    const fresh = waiting.filter((u) => u.lastId > (known.current.get(u.key) || 0) && u.key !== openKey)
    known.current = new Map(waiting.map((u) => [u.key, u.lastId]))
    if (!fresh.length) return undefined
    const newest = fresh[fresh.length - 1]
    const text = newest.count > 1 ? `${newest.count} new messages` : newest.group ? `${newest.from ? `${newest.from.split(' ')[0]} wrote` : 'New message'} in the group` : 'sent you a message'
    setToast({ ...newest, text })
    const timer = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [waiting, openKey])

  useEffect(() => {
    if (!panel) return undefined
    const onKey = (e) => e.key === 'Escape' && setPanel(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panel])

  if (!available) return null

  const open = (id, group = false) => { setPanel({ id, group: !!group }); setToast(null) }
  const countFor = (id) => unread.find((u) => u.id === id)?.count || 0
  const total = waiting.reduce((n, u) => n + u.count, 0)
  const faces = online.slice(0, MAX_FACES)
  const extra = online.length - faces.length

  return (
    <div className="people">
      {online.length > 0 && (
        <div className="people-faces" role="group" aria-label={`${online.length} other ${online.length === 1 ? 'person' : 'people'} online`}>
          {faces.map((p) => (
            <button key={p.id} type="button" className="face-btn" onClick={() => open(p.id)} title={`${p.name} is online. Click to chat.`} aria-label={`Chat with ${p.name}`}>
              <Face person={p} />
              {countFor(p.id) > 0 && <span className="people-count">{countFor(p.id)}</span>}
            </button>
          ))}
          {extra > 0 && <button type="button" className="face-btn face-more" onClick={() => open(null)} title={`See all ${online.length} people online`} aria-label={`${extra} more people online`}>+{extra}</button>}
        </div>
      )}
      {/* The chat bubble floats at the bottom right of the page, where people expect it (user request, 24 Nov 2026). */}
      <button type="button" className={`people-fab ${panel ? 'on' : ''}`} onClick={() => (panel ? setPanel(null) : open(null))} aria-expanded={!!panel} aria-label={total ? `Chat, ${total} unread` : 'Chat'} title="Chat with colleagues">
        {panel
          ? <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
          : <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="M8 10h8M8 13h5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>}
        {total > 0 ? <span className="people-count">{total > 99 ? '99+' : total}</span> : online.length > 0 && !panel ? <i className="people-here" aria-hidden="true" /> : null}
      </button>

      {panel && (
        <section className="people-panel" role="dialog" aria-label="Chat">
          {openId
            ? <Conversation key={openKey} id={openId} group={!!panel.group} online={online} onBack={() => open(null)} onClose={() => setPanel(null)} onRead={markRead} />
            : <PeopleList online={online} unread={unread} groupUnread={groupUnread} onOpen={open} onClose={() => setPanel(null)} />}
        </section>
      )}
      {toast && !panel && (
        <button type="button" className="people-toast" onClick={() => open(toast.id, toast.group)}>
          {toast.group ? <GroupFace name={toast.name} /> : <Face person={toast} />}
          <span><strong>{toast.name}</strong><span>{toast.text}</span></span>
        </button>
      )}
    </div>
  )
}

function PeopleList({ online, unread, groupUnread, onOpen, onClose }) {
  const [people, setPeople] = useState(null)
  const [groups, setGroups] = useState([])
  const [error, setError] = useState('')
  const [find, setFind] = useState('')

  useEffect(() => {
    let alive = true
    const load = () => call('/list').then((d) => { if (alive) { setPeople(d.people || []); setGroups(d.groups || []); setError('') } }).catch((err) => alive && setError(err.message))
    load()
    const timer = setInterval(load, LIST_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  // The header hears about arrivals and new messages sooner than this list does.
  const isOnline = (p) => online.some((o) => o.id === p.id) || p.online
  const unreadOf = (p) => unread.find((u) => u.id === p.id)?.count ?? p.unread ?? 0
  const q = find.trim().toLowerCase()
  const shown = (people || []).filter((p) => !q || p.name.toLowerCase().includes(q) || (p.team || '').toLowerCase().includes(q))
  const here = shown.filter(isOnline), away = shown.filter((p) => !isOnline(p))
  const shownGroups = groups.filter((g) => !q || g.name.toLowerCase().includes(q))
  const groupRow = (g) => {
    const count = groupUnread.find((u) => u.id === g.id)?.count ?? g.unread ?? 0
    return (
      <button key={`g${g.id}`} type="button" className="people-row" onClick={() => onOpen(g.id, true)}>
        <GroupFace name={g.name} size={34} />
        <span className="people-row-text">
          <span className="people-row-name">{g.name}</span>
          <span className="people-row-sub">{g.last ? `${g.last.mine ? 'You' : g.last.by}: ${g.last.body}` : `${g.members} ${g.members === 1 ? 'person' : 'people'} · no messages yet`}</span>
        </span>
        {g.last && <span className="people-row-when">{whenOf(g.last.at)}</span>}
        {count > 0 && <span className="people-count inline">{count}</span>}
      </button>
    )
  }
  const findLabel = groups.length ? 'Find a person, team or group' : 'Find a person or team'
  const row = (p) => (
    <button key={p.id} type="button" className="people-row" onClick={() => onOpen(p.id)}>
      <Face person={{ ...p, online: isOnline(p) }} size={34} />
      <span className="people-row-text">
        <span className="people-row-name">{p.name}</span>
        <span className="people-row-sub">{p.last ? `${p.last.mine ? 'You: ' : ''}${p.last.body}` : p.team || (isOnline(p) ? 'Online' : 'Not online')}</span>
      </span>
      {p.last && <span className="people-row-when">{whenOf(p.last.at)}</span>}
      {unreadOf(p) > 0 && <span className="people-count inline">{unreadOf(p)}</span>}
    </button>
  )

  return (
    <>
      <header className="people-head">
        <strong>Chat</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close chat">✕</button>
      </header>
      {people && people.length + groups.length > 6 && <input className="people-find" type="search" placeholder={findLabel} aria-label={findLabel} value={find} onChange={(e) => setFind(e.target.value)} />}
      <div className="people-list">
        {error && <div className="error-text small">{error}</div>}
        {!people && !error && <div className="muted small">Loading…</div>}
        {people && people.length === 0 && <div className="muted small">Nobody else has access to Prism yet.</div>}
        {shownGroups.length > 0 && <div className="people-group">Groups · {shownGroups.length}</div>}
        {shownGroups.map(groupRow)}
        {here.length > 0 && <div className="people-group">Online now · {here.length}</div>}
        {here.map(row)}
        {away.length > 0 && <div className="people-group">{here.length ? 'Not online' : 'Nobody else is online'}</div>}
        {away.map(row)}
        {people && people.length > 0 && shown.length === 0 && shownGroups.length === 0 && <div className="muted small">Nobody matches "{find}".</div>}
      </div>
    </>
  )
}

function Conversation({ id, group, online, onBack, onClose, onRead }) {
  const base = group ? `/group/${id}` : `/chat/${id}`
  const [them, setThem] = useState(null)
  const [messages, setMessages] = useState(null)
  const [seen, setSeen] = useState(0)
  const [more, setMore] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [gone, setGone] = useState(false) // the group was removed, or this person was taken out of it, while its chat was open
  const lastId = useRef(0)
  const scroller = useRef(null)
  const stick = useRef(true) // stay at the bottom unless the person has scrolled up to read

  const add = useCallback((list) => {
    if (!list.length) return
    setMessages((cur) => {
      const have = new Set((cur || []).map((m) => m.id))
      const next = [...(cur || []), ...list.filter((m) => !have.has(m.id))].sort((a, b) => a.id - b.id)
      lastId.current = next.length ? next[next.length - 1].id : 0
      return next
    })
  }, [])

  useEffect(() => {
    let alive = true
    const load = (first) => call(`${base}${first || !lastId.current ? '' : `?after=${lastId.current}`}`)
      .then((d) => {
        if (!alive) return
        setThem(d.them); setSeen(d.seen || 0); setError('')
        if (first) { setMessages(d.messages || []); lastId.current = d.messages?.length ? d.messages[d.messages.length - 1].id : 0; setMore(!!d.more) }
        else add(d.messages || [])
        onRead(id, group)
      })
      .catch((err) => { if (!alive) return; if (group && err.status === 404) setGone(true); else setError(err.message) })
    load(true)
    const timer = setInterval(() => load(false), CHAT_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [id, group, base, add, onRead])

  useLayoutEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight }, [messages])

  const older = async () => {
    if (!messages?.length) return
    const el = scroller.current, before = el.scrollHeight
    try {
      const d = await call(`${base}?before=${messages[0].id}`)
      stick.current = false
      setMessages((cur) => [...(d.messages || []), ...(cur || [])]); setMore(!!d.more)
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - before })
    } catch (err) { setError(err.message) }
  }

  const send = async (e) => {
    e?.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    setBusy(true); setError('')
    try {
      const d = await call(base, { method: 'POST', body: { body } })
      stick.current = true
      add([d.message]); setText('')
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  const isOnline = !group && (online.some((o) => o.id === id) || them?.online)
  const list = messages || []
  // A group's second line: who is in it, the people online first.
  const members = group ? (them?.members || []).map((m) => ({ ...m, online: !m.me && (online.some((o) => o.id === m.id) || m.online) })) : []
  const others = members.filter((m) => !m.me).sort((a, b) => Number(b.online) - Number(a.online))
  const hereNow = others.filter((m) => m.online).length
  const memberLine = `${members.length} ${members.length === 1 ? 'person' : 'people'}${hereNow ? ` · ${hereNow} online` : ''}${others.length ? ` · ${others.map((m) => m.name.split(' ')[0]).join(', ')}` : ''}`
  const firstName = group ? them?.name : them?.name?.split(' ')[0]
  return (
    <>
      <header className="people-head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to the list">‹</button>
        {them && (group ? <GroupFace name={them.name} size={30} /> : <Face person={{ ...them, online: isOnline }} size={30} />)}
        <span className="people-head-text" title={group ? others.map((m) => m.name).join(', ') : undefined}>
          <strong>{them?.name || '…'}</strong>
          {group ? <span>{them ? memberLine : ''}</span> : <span>{isOnline ? 'Online' : 'Not online'}{them?.team ? ` · ${them.team}` : ''}</span>}
        </span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close chat">✕</button>
      </header>
      <div className="people-messages" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>
        {more && <button type="button" className="link-btn people-older" onClick={older}>Show earlier messages</button>}
        {messages && messages.length === 0 && <div className="muted small people-empty">{group ? (others.length ? 'No messages yet. Say hello to the group.' : 'No messages yet. You are the only person in this group; add colleagues in Settings (the gear), under Groups.') : `No messages yet. Say hello to ${firstName || 'them'}.`}</div>}
        {list.map((m, i) => {
          const d = dayOf(m.at), showDay = i === 0 || dayOf(list[i - 1].at) !== d
          // In a group, say who wrote: once at the start of each run of that person's messages.
          const showBy = group && !m.mine && (showDay || list[i - 1].mine || list[i - 1].by?.id !== m.by?.id)
          return (
            <div key={m.id} className="people-msg-wrap">
              {showDay && <div className="people-day">{d}</div>}
              <div className={`people-msg ${m.mine ? 'mine' : ''}`}>
                {showBy && <span className="people-msg-by">{m.by?.name}</span>}
                <span className="people-msg-body">{m.body}</span>
                <span className="people-msg-meta">{timeOf(m.at)}{!group && m.mine && m.id <= seen ? ' · Seen' : ''}</span>
              </div>
            </div>
          )
        })}
      </div>
      {error && !gone && <div className="error-text small people-error">{error}</div>}
      {gone
        ? <div className="muted small people-error">This group has been removed, or you are no longer in it.</div>
        : them && !them.canMessage
        ? <div className="muted small people-error">{them.name} no longer has access to Prism, so you cannot send a message.</div>
        : (
          <form className="people-send" onSubmit={send}>
            <textarea
              rows={1} maxLength={MAX_MESSAGE} value={text} placeholder={`Message ${firstName || ''}`.trim()} aria-label="Message"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
            />
            <button type="submit" className="action-btn primary" disabled={busy || !text.trim()}>Send</button>
          </form>
        )}
    </>
  )
}
