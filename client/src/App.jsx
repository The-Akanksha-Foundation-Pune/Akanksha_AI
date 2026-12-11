import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MESSAGE_ACTIONS, MESSAGE_BLOCKS } from './modules/index.jsx'
import StepsBlock from './modules/steps.jsx'
import { fetchMe, logout, SignIn, UserChip } from './modules/auth.jsx'
import AdminPage from './modules/admin.jsx'
import UserSettings from './modules/userSettings.jsx'
import Icon from './modules/icons.jsx'
import PrismMark from './modules/PrismMark.jsx'
import Guide from './modules/guide.jsx'
import IntroFilm, { shownThisVisit, markShownThisVisit } from './modules/intro.jsx'
import OnlinePeople from './modules/people.jsx'
import ThemeSwitch from './modules/theme.jsx'
import AnswerMeta from './modules/answerMeta.jsx'
import PromptFooter from './modules/promptFooter.jsx'
import ClarifyDialog, { isClarifyReply } from './modules/clarify.jsx'
import BoardPage, { ShareChatButton } from './modules/boards.jsx'
import ArtifactsPage from './modules/artifacts.jsx'
import VoiceButton from './modules/voice.jsx'
import ExpandableTable from './modules/expandTable.jsx'
import FilesPage from './modules/files.jsx'
import './App.css'

const STORAGE_KEY = 'akanksha_ai_conversations'
const markdownComponents = { table: ExpandableTable }
const MODEL_LABELS = { 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5', 'claude-fable-5-1': 'Claude Fable 5.1' }

// Starter questions on the empty chat (user request, 24 Nov 2026): real analysis questions on assessments,
// attendance, RAZ and IT visits, not schema lookups. Each names its measure and period so it can be answered
// without a clarifying question; update the years when a new academic year starts.
const SUGGESTIONS = [
  'Compare each school\'s MOY results with the previous year\'s MOY, subject by subject, and rank schools by improvement',
  'Which schools\' attendance fell the most between August and October 2026? Show the monthly attendance for each',
  'In the MOY 2026-2027 RAZ assessment, what share of students in each grade are below their expected level, by school?',
  'Which schools have had no IT visit in the last 30 days, and which device issues came up most in visits this year?',
  'Do students with attendance below 75% this year score lower on RAZ accuracy and comprehension than the rest? Compare by grade',
  'Where is the gap between girls and boys widest in the latest MOY assessment? Break it down by grade and subject',
]

const uid = () => Math.random().toString(36).slice(2, 10)

// A chat that exists only in the browser until its first message is sent.
function newConversation() {
  return { id: `local-${uid()}`, local: true, title: 'New chat', messages: [], createdAt: Date.now() }
}

async function fetchConversations() {
  const r = await fetch('/api/modules/chats')
  if (!r.ok) return []
  const d = await r.json()
  return (d.conversations || []).map((c) => ({
    id: c.id, title: c.title, database: c.database_name, model: c.model, messages: undefined,
    messageCount: Number(c.message_count) || 0, updatedAt: c.updated_at,
    lastMessageId: c.last_message_id || null, lastRole: c.last_role || null, needsInput: !!Number(c.needs_input),
  }))
}

// One chat with its messages. `missing` when the chat is not this person's or no longer exists (404).
async function fetchChat(id) {
  try {
    const r = await fetch(`/api/modules/chats/${id}`)
    if (r.status === 404) return { missing: true }
    if (!r.ok) return { messages: [] }
    const d = await r.json()
    return { conversation: d.conversation || null, messages: d.messages || [] }
  } catch {
    return { messages: [] }
  }
}

// The open chat lives in the address, as /c/<id> under the app's base path, so a reload or a copied link opens it
// again (user request, 8 Dec 2026, "like ChatGPT"). A new chat that has not been sent yet is the bare address.
const BASE_PATH = import.meta.env.BASE_URL.replace(/\/+$/, '')
const chatUrl = (id) => `${BASE_PATH}/${id ? `c/${id}` : ''}`
function chatIdFromUrl() {
  const path = window.location.pathname
  if (!path.startsWith(BASE_PATH)) return null
  const m = path.slice(BASE_PATH.length).match(/^\/c\/([0-9a-f-]{36})\/?$/i)
  return m ? m[1] : null
}
// Stands in for a chat opened by its id (from the address, Back/Forward or My Files) until it has loaded.
const chatPlaceholder = (id) => ({ id, title: 'Chat', messages: undefined, messageCount: 1 })

// Sidebar dot. Prism has no permission prompt, so orange is only a clarifying question still waiting
// for an answer. Green is this tab's live reply. Blue is a finished reply in a chat that is not open.
const CLARIFY_PREFIX = 'To answer this I need a few details:'
const SEEN_KEY = 'akanksha_ai_chat_seen'
const STATUS_TIP = {
  running: 'Prism is answering this chat',
  attention: 'Prism is waiting for your answer',
  unread: 'New reply you have not opened',
  idle: 'Nothing waiting in this chat',
}

function readSeen(userId) {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}')
    return all[userId] && typeof all[userId] === 'object' ? all[userId] : null
  } catch { return null }
}

function writeSeen(userId, map) {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}')
    all[userId] = map
    localStorage.setItem(SEEN_KEY, JSON.stringify(all))
  } catch { /* the dots still work for this visit */ }
}

// The chat that was open, per person, so a refresh comes back to it instead of a new chat (user request, 9 Dec 2026).
const SETTINGS_TAB_KEY = 'akanksha_ai_settings_tab'
const ACTIVE_KEY = 'akanksha_ai_active_chat'
const PAGE_KEY = 'akanksha_ai_open_page'
// The page to reopen after a refresh: admin, guide, board, artifacts, files or settings:<section>.
function readPage(user) {
  let page = null
  try { page = sessionStorage.getItem(PAGE_KEY) } catch { return null }
  if (page === 'admin' && user?.role !== 'admin' && !user?.isSuperAdmin) return null
  return ['admin', 'guide', 'board', 'artifacts', 'files'].includes(page) || page?.startsWith('settings:') ? page : null
}
function readActive(userId) {
  try { const all = JSON.parse(localStorage.getItem(ACTIVE_KEY) || '{}'); return typeof all[userId] === 'string' ? all[userId] : null } catch { return null }
}
function writeActive(userId, id) {
  try {
    const all = JSON.parse(localStorage.getItem(ACTIVE_KEY) || '{}')
    if (id) all[userId] = id; else delete all[userId]
    localStorage.setItem(ACTIVE_KEY, JSON.stringify(all))
  } catch { /* a refresh then starts a new chat, as before */ }
}

function lastTurn(c) {
  if (c.messages) {
    for (let i = c.messages.length - 1; i >= 0; i--) {
      const m = c.messages[i]
      if (m.role === 'user' || m.role === 'assistant') return m
    }
    return null
  }
  if (!c.lastMessageId) return null
  return { id: c.lastMessageId, role: c.lastRole, pending: false, content: '', clarify: c.needsInput }
}

function needsAttention(c) {
  const last = lastTurn(c)
  if (!last || last.pending || last.role !== 'assistant') return false
  return !!last.clarify || String(last.content || '').includes(CLARIFY_PREFIX)
}

function chatStatus(c, { runningId, seen, viewing }) {
  if (runningId && c.id === runningId) return 'running'
  if (needsAttention(c)) return 'attention'
  const last = lastTurn(c)
  if (!viewing && seen && last && last.role === 'assistant' && !last.pending && Object.prototype.hasOwnProperty.call(seen, c.id) && seen[c.id] !== last.id) return 'unread'
  return 'idle'
}

// same rule as the server's (routes/chat.js): the first question, cut at a whole word
const chatTitle = (q) => { const t = String(q || '').replace(/\s+/g, ' ').trim(); if (t.length <= 80) return t; const cut = t.slice(0, 79); const sp = cut.lastIndexOf(' '); return `${cut.slice(0, sp > 40 ? sp : 79).replace(/[\s,;:.-]+$/, '')}…` }

export default function App() {
  const [auth, setAuth] = useState(null) // { user, mode, googleClientId, domain }
  useEffect(() => { fetchMe().then(setAuth) }, [])
  const [film, setFilm] = useState(null) // launch film over the app: 'again' (once per visit) or 'manual' (from the guide)
  const userId = auth?.user?.id
  const intro = auth?.user ? auth.intro : null // { watched, hidden }, or null when the film is off
  useEffect(() => {
    if (!userId || !intro || !intro.watched || intro.hidden || shownThisVisit(userId)) return
    markShownThisVisit(userId)
    setFilm('again')
  }, [userId, intro])
  if (!auth) return <div className="signin"><div className="muted">Loading…</div></div>
  // Dev sign-in answers with the user only, so /me is read again for the rest (the film, the Tether link).
  if (!auth.user) return <SignIn info={auth} onSignedIn={(user) => { setAuth({ ...auth, user }); fetchMe().then((me) => me.user && setAuth(me)) }} />
  // Never watched: the film is the whole page until it ends. The app is not drawn behind it.
  if (intro && !intro.watched && !intro.hidden) {
    return <IntroFilm mode="first" onDone={(watched) => { markShownThisVisit(userId); setAuth({ ...auth, intro: watched ? { ...intro, watched: true } : null }) }} />
  }
  return (
    <>
      <ChatApp key={auth.user.id} user={auth.user} tetherUrl={auth.tetherUrl} onWatchFilm={() => setFilm('manual')} onLogout={async () => { await logout(); setFilm(null); setAuth({ ...auth, user: null }) }} />
      {film && <IntroFilm mode={film} onDone={() => setFilm(null)} />}
    </>
  )
}

function ChatApp({ user, tetherUrl, onLogout, onWatchFilm }) {
  // The page open in this tab survives a refresh (user request, 10 Dec 2026: a refresh on Admin went back to the
  // chat). Kept in sessionStorage, so a new tab or window still opens on the chat. The open chat's address stays
  // in the bar behind a page, so it does not decide this.
  const [startPage] = useState(() => readPage(user))
  const [adminOpen, setAdminOpen] = useState(startPage === 'admin')
  const [guideOpen, setGuideOpen] = useState(startPage === 'guide') // the "What can I ask?" page
  const [settings, setSettings] = useState(startPage?.startsWith('settings:') ? startPage.slice(9) : null) // the Settings page behind the gear: null, or the id of the section that is open
  const [boardOpen, setBoardOpen] = useState(startPage === 'board') // the team board of pinned answers
  const [artifactsOpen, setArtifactsOpen] = useState(startPage === 'artifacts') // pages made from answers
  const [filesOpen, setFilesOpen] = useState(startPage === 'files') // My Files: downloads kept for this person
  useEffect(() => {
    const page = settings ? `settings:${settings}` : adminOpen ? 'admin' : guideOpen ? 'guide' : boardOpen ? 'board' : artifactsOpen ? 'artifacts' : filesOpen ? 'files' : null
    try {
      if (page) sessionStorage.setItem(PAGE_KEY, page)
      else sessionStorage.removeItem(PAGE_KEY)
    } catch { /* not remembered */ }
  }, [settings, adminOpen, guideOpen, boardOpen, artifactsOpen, filesOpen])
  const [fact, setFact] = useState(null) // today's fact from the records, shown on the empty chat
  useEffect(() => { fetch('/api/modules/daily/today').then((r) => (r.ok ? r.json() : null)).then((d) => d?.fact && setFact(d.fact)).catch(() => {}) }, [])
  const [quota, setQuota] = useState(null)
  const loadQuota = () => fetch('/api/modules/quota/me').then((r) => (r.ok ? r.json() : null)).then((q) => q && setQuota(q)).catch(() => {})
  const [credits, setCredits] = useState(null) // { granted, spent, balance }, or null when no credit limit applies
  const loadCredits = () => fetch('/api/modules/credits/me').then((r) => (r.ok ? r.json() : null)).then((d) => d && setCredits(d.credits)).catch(() => {})
  useEffect(() => { loadQuota(); loadCredits() }, [])
  const creditsOver = !!credits && credits.balance <= 0
  // The chat to open first: one named in the address (/c/<id>) opens at once, as a placeholder until its messages
  // load; otherwise the chat that was open before the last refresh, once the list confirms it still exists.
  const [conversations, setConversations] = useState(() => {
    const fromUrl = chatIdFromUrl()
    return fromUrl ? [newConversation(), chatPlaceholder(fromUrl)] : [newConversation()]
  })
  const [activeId, setActiveId] = useState(() => chatIdFromUrl() || conversations[0].id)
  const [seen, setSeen] = useState(() => readSeen(user.id))
  const restoreId = useRef(chatIdFromUrl() ? null : readActive(user.id)) // read once at mount: the effect below clears the stored id while the blank chat is open
  useEffect(() => {
    fetchConversations().then((list) => {
      // Merge the list in without losing what already loaded: messages fetched meanwhile, and a chat from the
      // address that is older than the 50 the list returns.
      setConversations((prev) => {
        const loaded = new Map(prev.filter((c) => !c.local).map((c) => [c.id, c]))
        const listed = new Set(list.map((c) => c.id))
        return [
          ...prev.filter((c) => c.local),
          ...list.map((c) => (loaded.get(c.id)?.messages !== undefined ? { ...c, messages: loaded.get(c.id).messages } : c)),
          ...prev.filter((c) => !c.local && !listed.has(c.id)),
        ]
      })
      // Back to the chat that was open before the refresh, if it still exists; its address replaces the bare one.
      const stored = restoreId.current
      if (stored && list.some((c) => c.id === stored)) {
        window.history.replaceState(null, '', chatUrl(stored))
        setActiveId(stored)
      }
      setSeen((prev) => {
        if (prev) return prev
        const next = {}
        for (const c of list) if (c.lastMessageId) next[c.id] = c.lastMessageId
        writeSeen(user.id, next)
        return next
      })
    })
  }, [user.id])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [runningId, setRunningId] = useState(null) // the chat whose reply is in flight in this tab
  const [asking, setAsking] = useState(null) // the question just sent, shown with the spinner until the chat's own messages take over
  // On narrow screens the sidebar overlays the chat, so it starts closed there.
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 720)
  const [tables, setTables] = useState([])
  const [tablesError, setTablesError] = useState('')
  const [tablesLoading, setTablesLoading] = useState(false)
  const [tablesLoadedAt, setTablesLoadedAt] = useState(null)
  const [databases, setDatabases] = useState([])
  // What people read for a database: its friendly name from the server (server/src/dbLabels.js), else the raw name.
  const dbLabelOf = (name) => (name && databases.find((d) => d.name === name)?.label) || name || ''
  const [dbName, setDbName] = useState(() => { try { return localStorage.getItem('akanksha_ai_db') || '' } catch { return '' } })
  // Auto: the server picks the database for each new chat from its first question.
  // Only admins may choose a database by hand; everyone else always runs in Auto (user request, 24 Nov 2026).
  const canPickDb = user.role === 'admin'
  const [autoDbPref, setAutoDb] = useState(() => { try { return localStorage.getItem('akanksha_ai_db_auto') !== '0' } catch { return true } })
  const autoDb = !canPickDb || autoDbPref
  useEffect(() => { if (canPickDb) { try { localStorage.setItem('akanksha_ai_db_auto', autoDbPref ? '1' : '0') } catch { /* ignore */ } } }, [autoDbPref, canPickDb])
  const [dbError, setDbError] = useState('')
  const [modelId, setModelId] = useState('')
  const [routing, setRouting] = useState(null) // { lookup, aggregate, analysis } model ids when routing is on
  const [selected, setSelected] = useState(() => new Set())
  const abortRef = useRef(null)
  const bottomRef = useRef(null)
  const messagesRef = useRef(null)
  const stickToBottom = useRef(true)
  const scrollingToBottom = useRef(false)
  const userScrolling = useRef(false)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const textareaRef = useRef(null)

  const active = useMemo(
    () => conversations.find((c) => c.id === activeId) || conversations[0],
    [conversations, activeId],
  )
  // Remember the open chat for the next refresh; a new, unsent chat clears it so "New chat" then refresh stays new.
  useEffect(() => { if (active) writeActive(user.id, active.local ? null : active.id) }, [active?.id, active?.local, user.id])
  useEffect(() => {
    if (!active || active.local || active.messages !== undefined) return
    const id = active.id
    fetchChat(id).then((d) => {
      if (d.missing) {
        // Not this person's chat, or deleted (opened from its address, Back/Forward or My Files).
        updateConversation(id, (c) => ({ ...c, messages: [], title: c.title === 'Chat' ? 'Chat no longer available' : c.title }))
        return
      }
      const meta = d.conversation
      updateConversation(id, (c) => ({ ...c, ...(meta ? { title: meta.title || c.title, database: meta.database || c.database } : {}), messages: d.messages }))
    })
  }, [active?.id])

  // Keep the address on the open chat. Moving to another chat adds a history entry, so Back returns to the last one.
  const activeUrl = active ? chatUrl(active.local ? '' : active.id) : ''
  useEffect(() => {
    if (activeUrl && window.location.pathname !== activeUrl) window.history.pushState(null, '', activeUrl)
  }, [activeUrl])

  // Files already kept for this chat, so an answer shows them again after a reload.
  useEffect(() => {
    const id = active?.id
    if (!id || active.local || !active.messages) return undefined
    let live = true
    fetch(`/api/modules/files?conversationId=${encodeURIComponent(id)}`).then(async (r) => {
      if (!r.ok || !live) return
      const d = await r.json().catch(() => ({}))
      if (!live || !d.files) return
      const byMessage = new Map()
      for (const file of d.files) {
        if (!byMessage.has(file.messageId)) byMessage.set(file.messageId, [])
        byMessage.get(file.messageId).push(file)
      }
      updateConversation(id, (c) => ({
        ...c,
        messages: (c.messages || []).map((m) => {
          const next = byMessage.get(m.id)
          if (!next && !m.files?.length) return m
          return { ...m, files: next }
        }),
      }))
    }).catch(() => {})
    return () => { live = false }
  }, [active?.id, active?.messages?.length, filesOpen])

  // Settings (user request, 9 Dec 2026: one place behind a gear for what a person sets for themselves).
  // `tab` opens one section, as the Team board's "Manage groups" does; without it, the section last looked at.
  const openSettings = (tab) => {
    let last = null
    try { last = localStorage.getItem(SETTINGS_TAB_KEY) } catch { /* the first section */ }
    setAdminOpen(false); setGuideOpen(false); setBoardOpen(false); setFilesOpen(false); setArtifactsOpen(false)
    setSettings(tab || last || 'preferences')
    loadQuota(); loadCredits()
  }
  const showSettingsTab = (tab) => {
    try { localStorage.setItem(SETTINGS_TAB_KEY, tab) } catch { /* not remembered */ }
    setSettings(tab)
  }
  const toggleSettings = () => (settings ? setSettings(null) : openSettings())

  const openChat = (id) => {
    if (!id) return
    setSettings(null)
    setFilesOpen(false)
    setGuideOpen(false)
    setBoardOpen(false)
    setAdminOpen(false)
    setConversations((prev) => (prev.some((c) => c.id === id) ? prev : [chatPlaceholder(id), ...prev]))
    setActiveId(id)
  }
  const storedMessages = active?.messages || []
  // While the database is being picked and the chat created, nothing is in the chat yet: show the question and the spinner at once.
  const activeMessages = asking && asking.chatId === active?.id
    ? [...storedMessages, { id: 'asking-user', role: 'user', content: asking.text, createdAt: asking.at }, { id: 'asking-assistant', role: 'assistant', content: '', steps: [], pending: true }]
    : storedMessages


  const loadDatabases = async (refresh = false) => {
    setDbError('')
    try {
      const r = await fetch(`/api/chat/databases${refresh ? '?refresh=1' : ''}`)
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`)
      setDatabases(d.databases)
      setModelId(d.model || '')
      setRouting(d.routing ? d.tiers : null)
      setDbName((cur) => (cur && d.databases.some((x) => x.name === cur) ? cur : d.default || d.databases[0]?.name || ''))
    } catch (e) {
      setDbError(e.message || 'Could not load databases')
    }
  }

  const loadTables = async (db, refresh = false) => {
    if (!db) return
    setTablesLoading(true)
    setTablesError('')
    try {
      const r = await fetch(`/api/chat/tables?db=${encodeURIComponent(db)}${refresh ? '&refresh=1' : ''}`)
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`)
      setTables(d.tables)
      setTablesLoadedAt(d.loadedAt)
      setSelected((prev) => new Set([...prev].filter((n) => d.tables.some((t) => t.name === n))))
    } catch (e) {
      setTablesError(e.message || 'Could not load tables')
    } finally {
      setTablesLoading(false)
    }
  }

  useEffect(() => { loadDatabases() }, [])
  useEffect(() => {
    if (!dbName) return
    try { localStorage.setItem('akanksha_ai_db', dbName) } catch { /* ignore */ }
    setTables([])
    setSelected(new Set())
    loadTables(dbName)
  }, [dbName])

  const refreshAll = async () => {
    await loadDatabases(true)
    await loadTables(dbName, true)
  }

  // Switching database starts a fresh chat if the current one already has messages for another database.
  const chooseDatabase = (name) => {
    if (name === dbName) return
    const chatDb = active.database || dbName
    setDbName(name)
    if (((active.messages || []).length || active.messageCount) && chatDb !== name) createChat()
  }


  const pinToBottom = () => {
    const el = messagesRef.current
    if (!el || !stickToBottom.current) return
    el.scrollTop = el.scrollHeight
  }

  // Follow new text only while the reader is already at the bottom. Scrolling up
  // shows the arrow and leaves the place they stopped. Pin before paint so opening
  // a chat does not flash the arrow.
  useLayoutEffect(() => {
    stickToBottom.current = true
    setShowScrollBottom(false)
    const el = messagesRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [active?.id])

  useLayoutEffect(() => {
    pinToBottom()
  }, [activeMessages, streaming, active?.id])

  useEffect(() => {
    const root = messagesRef.current
    const inner = root?.querySelector('.messages-inner, .empty')
    if (!root || !inner) return
    const observer = new ResizeObserver(() => pinToBottom())
    observer.observe(inner)
    return () => observer.disconnect()
  }, [active?.id, activeMessages.length === 0])

  const noteScroll = () => {
    const el = messagesRef.current
    if (!el) return
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    if (scrollingToBottom.current) {
      if (gap < 8) scrollingToBottom.current = false
      return
    }
    // Layout and new answers also scroll this pane. Only a real gesture should
    // decide that the reader has moved away from the bottom.
    if (!userScrolling.current) return
    const away = gap > 140
    stickToBottom.current = !away
    setShowScrollBottom(away && el.scrollHeight > el.clientHeight + 140)
    if (!away) userScrolling.current = false
  }

  const markUserScroll = () => {
    userScrolling.current = true
    scrollingToBottom.current = false
  }

  const scrollToBottom = () => {
    const el = messagesRef.current
    if (!el) return
    stickToBottom.current = true
    setShowScrollBottom(false)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      el.scrollTop = el.scrollHeight
      return
    }
    scrollingToBottom.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 200) + 'px'
  }, [input])

  const updateConversation = (id, updater) =>
    setConversations((prev) => prev.map((c) => (c.id === id ? updater(c) : c)))

  // Reuse an empty chat if there is one, so "New chat" never piles up blank conversations.
  const createChat = () => {
    const empty = conversations.find((c) => c.local && c.messages.length === 0)
    if (empty) {
      setActiveId(empty.id)
    } else {
      const c = newConversation()
      setConversations((prev) => [c, ...prev])
      setActiveId(c.id)
    }
    setInput('')
    textareaRef.current?.focus()
  }

  // Back and Forward: open the chat the address now names (loading it if it is not in the list), or a new chat.
  // One listener for the app's life; it calls the latest handler, which sees the current chats.
  const onPopRef = useRef(null)
  useEffect(() => {
    onPopRef.current = () => {
      const id = chatIdFromUrl()
      setArtifactsOpen(false)
      if (id) { openChat(id); return }
      setSettings(null)
      setFilesOpen(false)
      setGuideOpen(false)
      setBoardOpen(false)
      setAdminOpen(false)
      createChat()
    }
  })
  useEffect(() => {
    const onPop = () => onPopRef.current?.()
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Sidebar lists the last 15 chats that have messages (plus the open one if it is older), newest first, under
  // date headings. The search box looks through the titles of all loaded chats, not only those 15.
  const RECENT = 15
  const [chatSearch, setChatSearch] = useState('')
  const [editing, setEditing] = useState(null)
  const skipRename = useRef(false)
  const renameTimer = useRef(null)
  const renameOriginal = useRef('')
  const renameSeq = useRef(0)
  const chatGroups = useMemo(() => {
    const words = chatSearch.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const startOfToday = new Date().setHours(0, 0, 0, 0)
    const DAY = 86400000
    const heading = (c) => {
      const t = c.updatedAt ? new Date(c.updatedAt).getTime() : Date.now() // a chat not yet saved is from now
      if (!(t < startOfToday)) return 'Today'
      if (t >= startOfToday - DAY) return 'Yesterday'
      if (t >= startOfToday - 7 * DAY) return 'Last 7 days'
      if (t >= startOfToday - 30 * DAY) return 'Last 30 days'
      return 'Older'
    }
    const groups = []
    let shown = 0
    for (const c of conversations) {
      if (!(c.local ? c.messages.length > 0 : (c.messageCount > 0 || (c.messages || []).length > 0))) continue
      const title = String(c.title || '').toLowerCase()
      if (!words.every((w) => title.includes(w))) continue
      if (!words.length && ++shown > RECENT && c.id !== activeId) continue
      const h = heading(c)
      const g = groups.find((x) => x.heading === h)
      if (g) g.chats.push(c); else groups.push({ heading: h, chats: [c] })
    }
    const order = ['Today', 'Yesterday', 'Last 7 days', 'Last 30 days', 'Older']
    return groups.sort((a, b) => order.indexOf(a.heading) - order.indexOf(b.heading))
  }, [conversations, chatSearch, activeId])
  const chatOpen = !settings && !adminOpen && !guideOpen && !boardOpen && !filesOpen && !artifactsOpen
  // Opening a chat clears its unread mark once the latest reply is finished. A reply still being written stays unread if you leave.
  useEffect(() => {
    if (!chatOpen) return undefined
    const c = conversations.find((x) => x.id === activeId)
    if (!c || c.local) return undefined
    const last = lastTurn(c)
    if (!last || last.pending || last.role !== 'assistant') return undefined
    setSeen((prev) => {
      const base = prev || {}
      if (base[c.id] === last.id) return prev || base
      const next = { ...base, [c.id]: last.id }
      writeSeen(user.id, next)
      return next
    })
    return undefined
  }, [chatOpen, activeId, conversations, user.id])

  const writeTitle = async (id, title, previous) => {
    const seq = ++renameSeq.current
    updateConversation(id, (c) => ({ ...c, title }))
    if (String(id).startsWith('local-')) return
    try {
      const r = await fetch(`/api/modules/chats/${id}/title`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not rename this chat')
    } catch {
      if (seq === renameSeq.current) updateConversation(id, (c) => ({ ...c, title: previous }))
    }
  }

  // A pause while typing stores the name. Leaving the field stores it and closes the box. An empty name is put back.
  const storeRename = (id, name) => {
    const title = String(name || '').trim().slice(0, 255)
    const previous = renameOriginal.current
    const current = conversations.find((c) => c.id === id)
    if (!title) return false
    if (title === (current?.title ?? previous)) return true
    writeTitle(id, title, previous)
    return true
  }

  const saveRename = () => {
    if (renameTimer.current) { clearTimeout(renameTimer.current); renameTimer.current = null }
    if (skipRename.current) { skipRename.current = false; return }
    const pending = editing
    if (!pending) return
    setEditing(null)
    const previous = renameOriginal.current
    if (!storeRename(pending.id, pending.name)) {
      const current = conversations.find((c) => c.id === pending.id)
      if (current && current.title !== previous) writeTitle(pending.id, previous, current.title)
    }
  }

  const queueRename = (id, name) => {
    if (renameTimer.current) clearTimeout(renameTimer.current)
    renameTimer.current = setTimeout(() => {
      renameTimer.current = null
      storeRename(id, name)
    }, 400)
  }

  const cancelRename = () => {
    if (renameTimer.current) { clearTimeout(renameTimer.current); renameTimer.current = null }
    skipRename.current = true
    const pending = editing
    const previous = renameOriginal.current
    setEditing(null)
    if (!pending) return
    const current = conversations.find((c) => c.id === pending.id)
    if (current && current.title !== previous) writeTitle(pending.id, previous, current.title)
  }

  const deleteChat = (id) => {
    if (!id.startsWith('local-')) fetch(`/api/modules/chats/${id}`, { method: 'DELETE' }).catch(() => {})
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id)
      const result = next.length ? next : [newConversation()]
      if (id === activeId) setActiveId(result[0].id)
      return result
    })
  }


  const stop = () => abortRef.current?.abort()

  // opts.chat: send into that chat instead of the open one (a chat created in the same click, not yet in `active`).
  const send = async (textOverride, opts = {}) => {
    const text = (textOverride ?? input).trim()
    if (!text || streaming) return
    const chat = opts.chat || active
    let convId = chat.id
    setInput('')
    setStreaming(true)
    setRunningId(convId)
    setAsking({ chatId: convId, text, at: Date.now() })

    // Auto mode asks the server which database fits the question: always for a new chat, and for a follow-up so the
    // chat can move when the question is about other data. Any failure keeps the chat's database (or the last one used).
    let database = chat.database || (autoDb ? '' : dbName)
    // From "New chat" under an answer: the database the rules named, when this person can see it; otherwise the
    // picker chooses (opts.pick), even with Auto off, so the question does not land on the database that declined it.
    const named = opts.database && databases.some((d) => d.name === opts.database) ? opts.database : ''
    if (named) database = named
    else if (opts.pick) database = chat.database || ''
    let switchDatabase = false
    if (!named && (autoDb || opts.pick) && (!database || !opts.keepDb)) {
      try {
        const previous = [...(chat.messages || [])].reverse().find((m) => m.role === 'user')?.content || ''
        const r = await fetch('/api/modules/autodb/pick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: text, current: database, previous }) })
        const d = await r.json()
        if (r.ok && d.database && d.database !== database) {
          switchDatabase = !!database
          database = d.database
        }
      } catch { /* fall through */ }
    }
    if (!database) database = dbName
    if (database !== dbName) setDbName(database)

    // First message of a browser-only chat: create it on the server and swap the id.
    if (chat.local) {
      try {
        const named = chat.title && chat.title !== 'New chat' ? chat.title : undefined
        const r = await fetch('/api/modules/chats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ database, title: named }) })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Could not start a chat')
        const serverId = d.conversation.id
        const localId = convId // captured now: the updater below runs later, after convId has been reassigned
        setConversations((prev) => prev.map((c) => (c.id === localId ? { ...c, id: serverId, local: false, database, messageCount: 0 } : c)))
        setActiveId(serverId)
        window.history.replaceState(null, '', chatUrl(serverId)) // the new chat's address replaces the bare one
        setRunningId(serverId)
        convId = serverId
        opts.onChatCreated?.(serverId)
      } catch (err) {
        setStreaming(false)
        setRunningId(null)
        setAsking(null)
        updateConversation(convId, (c) => ({ ...c, messages: [...(c.messages || []), { id: uid(), role: 'assistant', content: '', error: err.message, steps: [] }] }))
        return
      }
    }

    const userMsg = { id: crypto.randomUUID(), role: 'user', content: text, createdAt: Date.now() }
    const assistantMsg = { id: crypto.randomUUID(), role: 'assistant', content: '', steps: [], pending: true }
    const history = [...(chat.messages || []), userMsg]

    setAsking(null)
    updateConversation(convId, (c) => ({
      ...c,
      title: (c.messages || []).length === 0 && (!c.title || c.title === 'New chat') ? chatTitle(text) : c.title,
      database,
      messageCount: (c.messageCount || 0) + 2,
      messages: [...history, assistantMsg],
    }))

    const controller = new AbortController()
    abortRef.current = controller

    const patchAssistant = (fn) =>
      updateConversation(convId, (c) => ({
        ...c,
        messages: c.messages.map((m) => (m.id === assistantMsg.id ? { ...m, ...(typeof fn === 'function' ? fn(m) : fn) } : m)),
      }))

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
          database,
          tables: [...selected],
          conversationId: convId,
          messageId: assistantMsg.id,
          userMessageId: userMsg.id,
          switchDatabase,
        }),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}))
        if (res.status === 429 && err.quota) setQuota(err.quota)
        if (err.credits) setCredits(err.credits)
        throw new Error(res.status === 401 ? 'Your session has expired. Sign out and sign in again.' : err.error || `Request failed (${res.status})`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let full = ''

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const frames = buffer.split('\n\n')
        buffer = frames.pop() ?? ''
        for (const frame of frames) {
          let event = 'message'
          let data = ''
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim()
            else if (line.startsWith('data:')) data += line.slice(5).trim()
          }
          if (!data) continue
          const payload = JSON.parse(data)
          if (event === 'text') {
            full += payload.text
            patchAssistant({ content: full })
          } else if (event === 'clarify') {
            patchAssistant({ clarify: { questions: payload.questions, open: true } })
          } else if (event === 'tool') {
            if (payload.module === 'clarify') continue // shown as a dialog, not as a step
            if (payload.module === 'coverage') continue // drawn as the strip under the answer, not as a step
            if (payload.module === 'newchat') continue // drawn as the "New chat" button under the answer, not as a step
            patchAssistant((m) => ({ steps: [...(m.steps || []), { id: payload.id, module: payload.module, tool: payload.tool, ui: payload.ui || {}, status: 'running' }] }))
          } else if (event === 'tool_result') {
            if (payload.ui?.coverage) patchAssistant((m) => ({ extras: { ...(m.extras || {}), coverage: payload.ui.coverage } }))
            if (payload.ui?.newChat) patchAssistant((m) => ({ extras: { ...(m.extras || {}), newChat: payload.ui.newChat } }))
            patchAssistant((m) => ({
              steps: (m.steps || []).map((s) => (s.id === payload.id ? { ...s, status: payload.error ? 'error' : 'done', error: payload.error, ui: { ...s.ui, ...(payload.ui || {}) } } : s)),
            }))
          } else if (event === 'error') {
            patchAssistant({ error: payload.message })
          } else if (event === 'done') {
            if (payload.quota) setQuota(payload.quota)
            if (payload.credits) setCredits(payload.credits)
            if (payload.cached) patchAssistant({ cached: payload.cachedAt || true })
            if (payload.model) patchAssistant({ model: payload.model, route: payload.route, meta: { model: payload.model, route: payload.route, effort: payload.effort, costUsd: payload.costUsd, latencyMs: payload.latencyMs, rounds: payload.rounds } })
            if (payload.numbers?.unmatched?.length) patchAssistant((m) => ({ extras: { ...(m.extras || {}), numbers: payload.numbers } }))
            if (payload.stop_reason === 'max_tokens') patchAssistant({ cutOff: true })
            if (payload.refusal) patchAssistant({ error: `Prism declined this request (${payload.refusal.category || 'policy'}).` })
          }
        }
      }
      patchAssistant({ pending: false, fresh: true }) // fresh: this answer arrived just now, so its chart plays the reveal
    } catch (err) {
      if (err.name === 'AbortError') patchAssistant({ pending: false })
      else patchAssistant({ pending: false, error: err.message })
    } finally {
      setStreaming(false)
      setRunningId(null)
      abortRef.current = null
    }
  }

  // "New chat" under an answer that belongs to other records: open a fresh chat (or the empty one) and ask the
  // question there, on the database the rules named. Once that chat exists, the answer is marked as used (here and
  // on the server), so its button stays disabled, also when the chat is reopened.
  const askInNewChat = (messageId, text, database) => {
    if (streaming || !text) return
    const sourceId = active.id
    const markStarted = (chatId) => {
      updateConversation(sourceId, (sc) => ({
        ...sc,
        messages: (sc.messages || []).map((x) => (x.id === messageId ? { ...x, extras: { ...(x.extras || {}), newChat: { ...x.extras?.newChat, startedChatId: chatId } } } : x)),
      }))
      fetch('/api/modules/newchat/started', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messageId, chatId }) }).catch(() => {})
    }
    const empty = conversations.find((c) => c.local && c.messages.length === 0)
    const c = empty || newConversation()
    if (!empty) setConversations((prev) => [c, ...prev])
    setActiveId(c.id)
    setGuideOpen(false)
    setBoardOpen(false)
    setAdminOpen(false)
    send(text, { chat: c, database, pick: true, onChatCreated: markStarted })
  }

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="app">
      <aside className={`sidebar ${sidebarOpen ? '' : 'collapsed'}`}>
        <div className="sidebar-header">
          <div className="brand"><PrismMark size={34} mode={streaming ? 'loop' : 'once'} />Prism</div>
          <button className="icon-btn" onClick={() => setSidebarOpen(false)} title="Hide sidebar">‹</button>
        </div>
        <button className="new-chat" onClick={() => { setSettings(null); setAdminOpen(false); setGuideOpen(false); setBoardOpen(false); setFilesOpen(false); setArtifactsOpen(false); createChat() }}>＋ New chat</button>
        <button type="button" className={`guide-link ${guideOpen ? 'on' : ''}`} onClick={() => { setSettings(null); setAdminOpen(false); setBoardOpen(false); setFilesOpen(false); setArtifactsOpen(false); setGuideOpen(true) }}>What can I ask?</button>
        <button type="button" className={`guide-link ${boardOpen ? 'on' : ''}`} onClick={() => { setSettings(null); setAdminOpen(false); setGuideOpen(false); setFilesOpen(false); setArtifactsOpen(false); setBoardOpen(true) }}>Team board</button>
        <button type="button" className={`guide-link ${filesOpen ? 'on' : ''}`} onClick={() => { setSettings(null); setAdminOpen(false); setGuideOpen(false); setBoardOpen(false); setArtifactsOpen(false); setFilesOpen(true) }}>My Files</button>
        <button type="button" className={`guide-link ${artifactsOpen ? 'on' : ''}`} onClick={() => { setSettings(null); setAdminOpen(false); setGuideOpen(false); setBoardOpen(false); setFilesOpen(false); setArtifactsOpen(true) }}>Artifacts</button>

        <div className="conv-search">
          <input type="search" placeholder="Search chats" aria-label="Search chats" value={chatSearch} onChange={(e) => setChatSearch(e.target.value)} />
        </div>
        <div className="conv-list">
          {chatGroups.map((g) => (
            <div key={g.heading} className="conv-group">
              <div className="conv-heading">{g.heading}</div>
              {g.chats.map((c) => {
                const status = chatStatus(c, { runningId, seen, viewing: chatOpen && c.id === active.id })
                const openChat = () => { setSettings(null); setAdminOpen(false); setGuideOpen(false); setBoardOpen(false); setFilesOpen(false); setArtifactsOpen(false); setActiveId(c.id) }
                return (
                  <div key={c.id} className={`conv-item ${c.id === active.id ? 'active' : ''}`}>
                    {editing?.id === c.id ? (
                      <form className="conv-rename" onSubmit={(e) => { e.preventDefault(); saveRename() }}>
                        <input
                          value={editing.name}
                          aria-label="Chat name"
                          maxLength={255}
                          autoFocus
                          onChange={(e) => { const name = e.target.value; setEditing({ id: c.id, name }); queueRename(c.id, name) }}
                          onBlur={() => saveRename()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); saveRename() }
                            if (e.key === 'Escape') { e.preventDefault(); cancelRename() }
                          }}
                        />
                      </form>
                    ) : (
                      <button type="button" className="conv-open" onClick={openChat}>
                        <span className={`conv-status ${status}`} title={STATUS_TIP[status]} aria-label={STATUS_TIP[status]} />
                        <span className="title" title={c.title}>{c.title}</span>
                      </button>
                    )}
                    {editing?.id !== c.id && (
                      <>
                        <button type="button" className="rename" title="Rename" aria-label={`Rename ${c.title}`} onClick={() => { renameOriginal.current = c.title || ''; setEditing({ id: c.id, name: c.title || '' }) }}>✎</button>
                        <button type="button" className="del" title="Delete" aria-label={`Delete ${c.title}`} onClick={() => deleteChat(c.id)}>✕</button>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
          {chatGroups.length === 0 && chatSearch.trim() && <div className="conv-empty">No chats match “{chatSearch.trim()}”.</div>}
        </div>

        <div className="sidebar-user">
          <UserChip user={user} quota={quota} credits={credits} onLogout={onLogout} adminOpen={adminOpen} onAdmin={() => { setSettings(null); setGuideOpen(false); setBoardOpen(false); setFilesOpen(false); setArtifactsOpen(false); setAdminOpen((o) => !o); loadQuota(); loadCredits() }} settingsOpen={!!settings} onSettings={toggleSettings} />
        </div>
      </aside>

      <main className="main">
        {user.actingAs && (
          <div className="viewas-bar" role="status">
            <span>Viewing Prism as <strong>{user.actingAs.name || user.actingAs.email}</strong> ({user.actingAs.role}). You see and can ask only what they can. Chats and usage are saved under your own name.</span>
            <button type="button" className="action-btn" onClick={async () => { await fetch('/api/modules/auth/view-as/stop', { method: 'POST' }); window.location.assign(import.meta.env.BASE_URL) }}>Stop viewing</button>
          </div>
        )}
        <header className="topbar">
          {!sidebarOpen && (
            <button className="icon-btn" onClick={() => setSidebarOpen(true)} title="Show sidebar">☰</button>
          )}
          <div className="topbar-title">{settings ? 'Settings' : adminOpen ? 'Admin' : guideOpen ? 'Guide' : boardOpen ? 'Team board' : filesOpen ? 'My Files' : artifactsOpen ? 'Artifacts' : active.title}</div>
          {/* Only admins see the database picker; for everyone else the database is always picked automatically (user request, 8 Dec 2026). */}
          {!adminOpen && canPickDb && (
            <span className="db-picker" title="Auto picks the database from your question. Choose one yourself to fix it; changing it starts a new chat.">
              <select
                id="db-select"
                className="db-select"
                value={active.database || (autoDb ? '__auto__' : dbName)}
                onChange={(e) => {
                  const v = e.target.value
                  if (v === '__auto__') {
                    setAutoDb(true)
                    if ((active.messages || []).length || active.messageCount) createChat()
                  } else {
                    setAutoDb(false)
                    chooseDatabase(v)
                  }
                }}
                aria-label="Database"
              >
                <option value="__auto__">Auto</option>
                {!(databases.some((d) => d.name === (active.database || dbName))) && (active.database || dbName) && <option value={active.database || dbName}>{active.database || dbName}</option>}
                {databases.map((d) => <option key={d.name} value={d.name}>{autoDb && d.name === active.database ? `Auto · ${d.name}` : d.name}</option>)}
              </select>
              <button type="button" className={`icon-btn refresh ${tablesLoading ? 'spinning' : ''}`} onClick={refreshAll} disabled={tablesLoading} title="Reload databases and tables" aria-label="Refresh databases">↻</button>
              {dbError && <span className="error-text small">{dbError}</span>}
            </span>
          )}
          {/* The model pill ("Auto · Haiku 5.5 → Sonnet 5.5") is for admins only (user request, 8 Dec 2026). */}
          {!adminOpen && user.role === 'admin' && (routing
            ? <div className="model-pill" title={`Lookups: ${MODEL_LABELS[routing.lookup] || routing.lookup}\nAggregates: ${MODEL_LABELS[routing.aggregate] || routing.aggregate}\nAnalysis: ${MODEL_LABELS[routing.analysis] || routing.analysis}`}>Auto · {(MODEL_LABELS[routing.lookup] || routing.lookup).replace('Claude ', '')} → {(MODEL_LABELS[routing.analysis] || routing.analysis).replace('Claude ', '')}</div>
            : <div className="model-pill" title={modelId}>{MODEL_LABELS[modelId] || modelId || "Model"}</div>)}
          {chatOpen && <ShareChatButton conversation={active} />}
          <ThemeSwitch />
          <button type="button" className={`icon-btn gear-btn ${settings ? 'on' : ''}`} onClick={toggleSettings} aria-pressed={!!settings} aria-label="Settings" title={settings ? 'Close settings' : 'Settings: your preferences, theme, groups and account'}><Icon name="gear" /></button>
          <OnlinePeople />
          {tetherUrl && <a className="action-btn tether-back" href={tetherUrl} title="Return to the Tether home page">← Back to Tether</a>}
        </header>
        {(() => {
          const last = activeMessages[activeMessages.length - 1]
          if (!last?.clarify?.open || last.pending || streaming) return null
          const close = () => updateConversation(active.id, (c) => ({ ...c, messages: c.messages.map((x) => (x.id === last.id ? { ...x, clarify: { ...x.clarify, open: false } } : x)) }))
          return <ClarifyDialog questions={last.clarify.questions} onClose={close} onSubmit={(text) => { close(); send(text, { keepDb: true }) }} />
        })()}
        {settings ? <UserSettings user={user} tab={settings} onTab={showSettingsTab} quota={quota} credits={credits} databases={databases} onWatchFilm={onWatchFilm} onLogout={onLogout} /> : adminOpen ? <AdminPage user={user} databases={databases} /> : guideOpen ? <Guide databases={databases} onWatchFilm={onWatchFilm} onClose={() => setGuideOpen(false)} onAsk={(q) => { setGuideOpen(false); send(q) }} /> : boardOpen ? <BoardPage onGroups={() => openSettings('groups')} onClose={() => setBoardOpen(false)} onAsk={(q) => { setBoardOpen(false); send(q) }} /> : filesOpen ? <FilesPage onOpenChat={openChat} /> : artifactsOpen ? <ArtifactsPage onClose={() => setArtifactsOpen(false)} /> : (<>

        <div className="chat-scroll">
        <section
          className="messages"
          ref={messagesRef}
          onScroll={noteScroll}
          onWheel={markUserScroll}
          onTouchMove={markUserScroll}
          onPointerDown={markUserScroll}
        >
          {activeMessages.length === 0 ? (
            <div className="empty">
              <h1>Ask about your data</h1>
              <p>{autoDb ? 'Prism picks the right database for your question and runs read-only queries to answer.' : `Prism can see every table in ${dbName || 'the database'} and runs read-only queries to answer.`}</p>
              <p className="empty-guide"><button type="button" className="link-btn" onClick={() => setGuideOpen(true)}>See everything you can ask about →</button></p>
              {fact && (
                <div className="fact">
                  <span className="fact-tag">From the records today</span>
                  <span className="fact-text">{fact.headline}</span>
                  <button type="button" className="link-btn" onClick={() => send(fact.question)}>Look into this →</button>
                </div>
              )}
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="suggestion" onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            </div>
          ) : (
            <div className="messages-inner">
              {/* A clarifying turn that was answered in the dialog is not drawn: neither Prism's list of questions nor the
                  reply made of the person's choices. The answer that follows says what was used. */}
              {activeMessages.map((m, mi) => isClarifyReply(activeMessages[mi - 1], m) || isClarifyReply(m, activeMessages[mi + 1]) ? null : (
                <div key={m.id} className={`msg ${m.role}`}>
                  {m.role === 'assistant' && <div className="avatar">AI</div>}
                  <div className="bubble">
                    {m.role === 'assistant' ? (
                      <>
                        <StepsBlock message={m} />
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{m.content}</ReactMarkdown>
                        {m.pending && m.content && <span className="cursor" />}
                        <AnswerMeta message={m} defaultModel={modelId} />
                        {m.cached && <div className="cached-note">Reused your earlier answer to this exact question{typeof m.cached === 'string' ? ` from ${new Date(m.cached).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}. No tokens used.</div>}
                        {MESSAGE_BLOCKS.map((Block, i) => (
                          <Block
                            key={i}
                            conversation={active}
                            message={m}
                            onNewChat={askInNewChat}
                            busy={streaming}
                            database={active.database || dbName}
                            modelLabel={MODEL_LABELS[modelId] || modelId}
                            onStepChange={(stepId, patch) => updateConversation(active.id, (c) => ({ ...c, messages: c.messages.map((x) => (x.id === m.id ? { ...x, steps: (x.steps || []).map((st) => (st.id === stepId ? { ...st, ...patch } : st)) } : x)) }))}
                          />
                        ))}
                        {m.cutOff && !m.pending && (
                          <div className="cached-note">
                            This answer reached the length limit and stops here.{' '}
                            {m.id === activeMessages[activeMessages.length - 1].id && (
                              <button className="link-btn" disabled={streaming} onClick={() => send('Continue exactly where you stopped. Do not repeat what you already wrote; if you are in the middle of a table, repeat only its header row.')}>Continue</button>
                            )}
                          </div>
                        )}
                        {m.error && <div className="error-text">{m.error}</div>}
                        {m.clarify && !m.pending && m.id === activeMessages[activeMessages.length - 1].id && (
                          <div className="msg-actions">
                            <button className="action-btn primary" onClick={() => updateConversation(active.id, (c) => ({ ...c, messages: c.messages.map((x) => (x.id === m.id ? { ...x, clarify: { ...x.clarify, open: true } } : x)) }))}>Answer these</button>
                          </div>
                        )}
                        {!m.pending && m.content && !m.clarify && (
                          <div className="msg-actions">
                            {MESSAGE_ACTIONS.map((Action, i) => (
                              <Action
                                key={i}
                                conversation={active}
                                message={m}
                                database={active.database || dbName}
                                modelLabel={MODEL_LABELS[modelId] || modelId}
                                onMessageChange={(patch) => updateConversation(active.id, (c) => ({ ...c, messages: c.messages.map((x) => (x.id === m.id ? { ...x, ...patch } : x)) }))}
                              />
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="prompt-text">{m.content}</div>
                        {(() => {
                          const next = activeMessages[activeMessages.findIndex((x) => x.id === m.id) + 1]
                          const status = !next ? 'sent' : next.pending ? 'working' : next.error && !next.content ? 'failed' : 'answered'
                          return <PromptFooter message={m} status={status} canRetry={!streaming} onRetry={(text) => send(text)} />
                        })()}
                      </>
                    )}
                  </div>
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </section>
        {showScrollBottom && (
          <button type="button" className="scroll-bottom" onClick={scrollToBottom} aria-label="Scroll to bottom" title="Scroll to bottom">
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M9 3.25v8.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M4.25 8.75 9 13.75l4.75-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        </div>

        <footer className="composer">
          <div className="composer-inner">
            <textarea
              ref={textareaRef}
              rows={1}
              placeholder={creditsOver ? 'Your credits are over. Please ask an admin to add more.' : `Ask a question about ${dbLabelOf(active.database || (autoDb ? '' : dbName)) || 'your data'}…`}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={streaming || creditsOver}
            />
            <div className="composer-row">
              {creditsOver
                ? <span className="hint credits-over">Your credits are over. {credits.monthlyRefill ? 'They refill on the 1st of next month, or ask an admin to add more.' : 'Please ask an admin to add more credits to keep using Prism.'}</span>
                : <span className="hint">Enter to send · Shift+Enter for a new line</span>}
              <div className="composer-actions">
                <VoiceButton
                  disabled={streaming || creditsOver}
                  onText={(text, autoSend) => {
                    // Words already typed in the box go first. Sent at once unless the setting is off or an answer is still coming.
                    const question = (input.trim() ? `${input.trimEnd()} ` : '') + text
                    if (autoSend && !streaming && !creditsOver) send(question)
                    else { setInput(question); textareaRef.current?.focus() }
                  }}
                />
                {streaming ? (
                  <button className="send stop" onClick={stop} title="Stop">■</button>
                ) : (
                  <button className="send" onClick={() => send()} disabled={!input.trim() || creditsOver} title="Send">↑</button>
                )}
              </div>
            </div>
          </div>
          <p className="composer-note">Prism is AI-powered and can make mistakes. Cross-check its answers before you rely on them. Your prompts may be used by the Akanksha IT Team for LLM inferencing.</p>
        </footer>
        </>)}
      </main>
    </div>
  )
}
