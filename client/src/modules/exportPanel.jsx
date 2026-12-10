import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import PrismSpinner from './PrismSpinner.jsx'

// One panel for every button under an answer (user request, 9 Dec 2026: "open it into a panel and show the output,
// and a Redesign button that opens a small chat for changes"). The panel shows what the file will hold, Download
// saves it, and Redesign opens a chat beside the preview: each message goes to /export/revise, which changes the
// document (the plan for pages and slides, the text for Word, Excel and PDF) and the preview is drawn again.
// Nothing is downloaded until Download is clicked.

export const KIND_LABEL = { docx: 'Word / Docs', xlsx: 'Excel / Sheets', pptx: 'Slides', page: 'Web page', pdf: 'PDF' }
const EXT = { docx: 'docx', xlsx: 'xlsx', pptx: 'pptx', pdf: 'pdf', page: 'html' }

const SUGGEST = {
  page: ['Design it again from scratch', 'Make it shorter', 'Use different colours', 'Put the table first'],
  pptx: ['Fewer slides', 'Use different colours', 'Add a slide on what to do next', 'Simpler words'],
  docx: ['Make it shorter', 'Start with a one-line summary', 'Simpler words', 'Put the table first'],
  xlsx: ['Leave out the notes sheet', 'Shorter notes'],
  pdf: ['Make it shorter', 'Start with a one-line summary', 'Simpler words'],
}

async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data
}

async function postBlob(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) {
    const e = await res.json().catch(() => ({}))
    throw new Error(e.error || `Could not make the file (${res.status})`)
  }
  const name = res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
  // a download the server kept in My Files (files module) says so in these headers
  const keptId = res.headers.get('X-Prism-File-Id')
  const kept = keptId ? {
    id: keptId,
    name: decodeURIComponent(res.headers.get('X-Prism-File-Name') || ''),
    format: res.headers.get('X-Prism-File-Format') || '',
    variant: res.headers.get('X-Prism-File-Variant') || '',
    status: 'downloaded',
  } : null
  return { blob: await res.blob(), name, kept }
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

// A photo from the person's computer, shrunk to at most 1400 px and re-encoded as JPEG in the browser: smaller to
// send and store, and the camera's EXIF data (GPS position included) is not copied into the new file.
const MAX_SIDE = 1400
const MAX_PICTURES = 6
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale))
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h })
  const g = canvas.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h) // transparent PNG areas become white, not black
  g.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  return { data: canvas.toDataURL('image/jpeg', 0.82), w, h }
}
const captionFromName = (name) => String(name).replace(/\.[a-z0-9]+$/i, '').replace(/^(img|dsc|pxl|photo)[_-]?\d*[_-]?/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)

const DOC_KINDS = new Set(['docx', 'xlsx', 'pdf'])
// The chat's name is cut from the first question; a cut-off name makes a poor document title, so then use the question whole.
const docTitle = (s) => {
  const t = String(s?.title || '').trim()
  const q = String(s?.question || '').replace(/\s+/g, ' ').trim()
  if (t && !(q.length > t.length && q.startsWith(t.replace(/…$/, '')))) return t
  return (q.length > 120 ? `${q.slice(0, 117)}…` : q) || 'Report'
}

const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''))

const shareLink = (token) => `${window.location.origin}${import.meta.env.BASE_URL}api/modules/export/page/shared/${token}`
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// ---- previews ----

function DocxBlob({ blob }) {
  const body = useRef(null)
  const style = useRef(null)
  const scroller = useRef(null)
  const [state, setState] = useState('loading')
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const { renderAsync } = await import('docx-preview')
        if (!live || !body.current) return
        body.current.replaceChildren()
        await renderAsync(blob, body.current, style.current, { className: 'docx', inWrapper: true, ignoreLastRenderedPageBreak: true, breakPages: true, renderHeaders: true, renderFooters: true, useBase64URL: true })
        if (live) setState('ready')
      } catch (err) {
        if (live) setState(err.message || 'Could not draw this document')
      }
    })()
    return () => { live = false }
  }, [blob])
  useEffect(() => {
    if (state !== 'ready' || !scroller.current) return undefined
    const fit = () => {
      const wrap = body.current?.querySelector('.docx-wrapper')
      const page = wrap?.querySelector('section.docx')
      if (!wrap || !page) return
      wrap.style.zoom = ''
      const room = scroller.current.clientWidth - 24
      const k = Math.min(1, room / page.offsetWidth)
      if (k < 1) wrap.style.zoom = String(k)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(scroller.current)
    return () => ro.disconnect()
  }, [state, blob])
  return (
    <div className="xp-scroll fv-docx" ref={scroller}>
      {state === 'loading' && <p className="muted fv-wait">Opening the document…</p>}
      {state !== 'loading' && state !== 'ready' && <p className="guide-about">{state}. Download it to open it in Word.</p>}
      <div ref={style} />
      <div ref={body} />
    </div>
  )
}

function DocPreview({ title, question, markdown }) { // question '' = the block is hidden
  return (
    <div className="xp-scroll xp-paper-bg">
      <article className="xp-paper">
        <h1>{title || 'Report'}</h1>
        <p className="xp-meta">Prism · Akanksha Foundation</p>
        {question && <><p className="xp-q-label">Question</p><p className="xp-q">{question}</p></>}
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
      </article>
    </div>
  )
}

function SheetPreview({ sheets }) {
  const [tab, setTab] = useState(0)
  const sheet = sheets[Math.min(tab, sheets.length - 1)]
  if (!sheet) return <div className="xp-empty">This answer has no table or text to put in a sheet.</div>
  const cols = Math.max(1, ...sheet.rows.map((r) => r.length))
  const letter = (i) => String.fromCharCode(65 + (i % 26))
  return (
    <div className="xp-sheet">
      <div className="xp-scroll">
        <table className="xp-grid">
          <thead><tr><th />{Array.from({ length: cols }, (_, i) => <th key={i}>{letter(i)}</th>)}</tr></thead>
          <tbody>
            {sheet.rows.map((r, i) => (
              <tr key={i} className={i === 0 ? 'head' : ''}><th>{i + 1}</th>{Array.from({ length: cols }, (_, c) => <td key={c}>{r[c] ?? ''}</td>)}</tr>
            ))}
          </tbody>
        </table>
        {sheet.total > sheet.rows.length && <p className="xp-more">Showing the first {sheet.rows.length - 1} rows of {sheet.total - 1}. The file has them all.</p>}
      </div>
      <div className="xp-tabs">{sheets.map((s, i) => <button key={i} type="button" className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{s.name}</button>)}</div>
    </div>
  )
}

const numericCell = (value) => value === '' || value == null || /^[-+]?[\d,]*\.?\d+%?$/.test(String(value))

function slideCols(table) {
  const align = table.align?.length === table.header.length ? table.align : table.header.map((_, i) => {
    const cells = table.rows.map((row) => row[i])
    return cells.length > 0 && cells.every(numericCell) ? 'right' : 'left'
  })
  if (table.widths?.length === table.header.length) {
    const sum = table.widths.reduce((n, w) => n + w, 0) || 1
    return { align, widths: table.widths.map((w) => `${(w / sum) * 100}%`) }
  }
  const weights = align.map((a, i) => (a === 'left' ? Math.max(12, String(table.header[i] || '').length) : 8))
  const sum = weights.reduce((n, x) => n + x, 0) || 1
  return { align, widths: weights.map((w) => `${(w / sum) * 100}%`) }
}

function SlidePreview({ slides, colors, pictures = [] }) {
  const c = (hex) => `#${hex}`
  return (
    <div className="xp-scroll xp-slides">
      {slides.map((s, i) => {
        const dark = s.type === 'cover' || s.type === 'end'
        return (
          <section key={i} className={`xp-slide ${s.type}${s.type === 'table' ? ' table' : ''}`} style={{ ...(dark ? { background: c(colors.ink), color: '#fff' } : { color: c(colors.ink) }), ...(s.type === 'table' ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'auto minmax(0, 1fr)' } : {}) }}>
            <span className="xp-slide-no">{i + 1}</span>
            {s.type === 'cover' && <>
              <div className="xp-bars">{colors.bars.map((b, k) => <i key={k} style={{ background: c(b), height: `${[34, 56, 44, 70][k]}%` }} />)}</div>
              <p className="xp-label" style={{ color: c(colors.mint) }}>{s.label}</p>
              <h2>{s.title}</h2>
              {s.text && <p className="xp-take" style={{ color: c(colors.faint) }}>{s.text}</p>}
            </>}
            {s.type === 'figures' && <>
              <h3>{s.title}</h3>
              <div className="xp-figs">{s.figures.map((f, k) => <div key={k} style={{ background: c(colors.soft) }}>{f.icon && <i className="xp-ico">{f.icon}</i>}<b>{f.value}</b><span>{f.label}</span></div>)}</div>
            </>}
            {s.type === 'section' && <>
              <h3>{s.icon && <span className="xp-ico-badge" style={{ background: c(colors.accent) }}>{s.icon}</span>}{s.title}</h3>
              {s.points.length > 0 && <ul>{s.points.map((p, k) => <li key={k}>{p}</li>)}</ul>}
              {s.notes && <p className="xp-notes">Speaker notes: {s.notes}</p>}
            </>}
            {s.type === 'table' && s.table && (() => {
              const cols = slideCols(s.table)
              const share = `${100 / (s.table.rows.length + 1)}%`
              const ink = c(colors.ink)
              const place = (a) => (a === 'right' ? 'r' : a === 'center' ? 'c' : 'l')
              const band = (k) => (k % 2 ? { background: c(colors.pale || colors.soft) } : {})
              return (
                <>
                  <h3 style={{ gridRow: 1 }}>{s.icon && <span className="xp-ico-badge" style={{ background: c(colors.accent) }}>{s.icon}</span>}{s.title}</h3>
                  <div className="xp-slide-table" style={{ gridRow: 2, gridColumn: 1, minWidth: 0, maxWidth: '100%', minHeight: 0, width: '100%', height: '100%', overflow: 'hidden' }}>
                    <table style={{ width: '100%', maxWidth: '100%', height: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
                      <colgroup>{cols.widths.map((w, k) => <col key={k} style={{ width: w }} />)}</colgroup>
                      <thead><tr style={{ height: share, background: ink }}>{s.table.header.map((h, k) => <th key={k} className={place(cols.align[k])} style={{ background: ink, color: '#fff', borderColor: ink, height: share }}>{h}</th>)}</tr></thead>
                      <tbody>{s.table.rows.map((r, k) => <tr key={k} style={{ height: share }}>{r.map((v, j) => <td key={j} className={place(cols.align[j])} style={{ height: share, ...band(k) }}>{v}</td>)}</tr>)}</tbody>
                    </table>
                  </div>
                </>
              )
            })()}
            {s.type === 'picture' && <>
              <h3>{s.icon && <span className="xp-ico-badge" style={{ background: c(colors.accent) }}>{s.icon}</span>}{s.title}</h3>
              {pictures.find((p) => p.id === s.image) && <img className="xp-slide-pic" src={pictures.find((p) => p.id === s.image).data} alt={s.caption || ''} />}
              {s.caption && <p className="xp-pic-cap">{s.caption}</p>}
            </>}
            {s.type === 'end' && <><h3>{s.title}</h3><p className="xp-take" style={{ color: c(colors.faint) }}>{s.text}</p></>}
          </section>
        )
      })}
    </div>
  )
}

// ---- the panel ----

/**
 * kind: docx | xlsx | pptx | page | pdf. source: the answer ({title, question, markdown, coverage, database, context,
 * messageId, conversationId}); null for a stored page opened from Artifacts (no Redesign then). initialPage: a page
 * already made ({html, name, id, shared}).
 */
export default function ExportPanel({ kind, source, initialPage, onClose, onKept }) {
  const [view, setView] = useState(initialPage ? { page: initialPage } : null)
  // what the file is made from; for Word / Excel / PDF, Redesign can also change the title and hide the question block
  const [doc, setDoc] = useState(source ? { markdown: source.markdown, ...(DOC_KINDS.has(kind) ? { title: docTitle(source), showQuestion: true } : {}) } : {})
  const [loading, setLoading] = useState(!initialPage)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [chat, setChat] = useState([])
  const [draft, setDraft] = useState('')
  const [pictures, setPictures] = useState([]) // { id, caption, data, w, h, placed }
  const fileInput = useRef(null)
  const canPicture = kind === 'page' || kind === 'pptx'
  const sendPics = () => pictures.map(({ id, caption, data, w, h }) => ({ id, caption, data, w, h }))
  const [thinking, setThinking] = useState(false)
  const frame = useRef(null)
  const chatEnd = useRef(null)
  const pdfUrl = useRef('')
  const started = useRef(false) // React runs effects twice in development: draw (and pay for a plan) once
  const sending = useRef(false) // a second click before the first reply would send the change twice

  const base = source ? { title: doc.title || source.title, question: doc.showQuestion === false ? '' : source.question, markdown: source.markdown, coverage: source.coverage, database: source.database, context: source.context } : null

  // Draw the preview for the current state of the document.
  const draw = async (state, { fresh = false } = {}) => {
    setLoading(true); setError('')
    const head = state.title ? { title: state.title, question: state.showQuestion === false ? '' : source?.question } : {}
    try {
      if (kind === 'page') {
        const r = await postJson('/api/modules/export/page', { ...base, messageId: source.messageId, conversationId: source.conversationId, fresh, format: 'json' })
        setDoc({ plan: r.plan })
        if (r.pictures?.length) setPictures(r.pictures.map((p) => ({ ...p, placed: true })))
        setView({ page: { html: r.html, name: r.name, id: r.id, shared: r.shared } })
      } else if (kind === 'pptx') {
        const r = await postJson('/api/modules/export/pptx', { ...base, plan: state.plan, preview: true, pictures: sendPics() })
        setDoc({ plan: r.plan })
        setView({ slides: r.slides, colors: r.colors, planned: r.planned })
      } else if (kind === 'xlsx') {
        const r = await postJson('/api/modules/export/xlsx', { ...base, ...head, markdown: state.markdown, preview: true })
        setView({ sheets: r.sheets })
      } else if (kind === 'docx') {
        const { blob } = await postBlob('/api/modules/export/docx', { ...base, ...head, markdown: state.markdown, preview: true })
        setView({ docx: blob, markdown: state.markdown })
      } else if (kind === 'pdf') {
        const { blob, name } = await postBlob('/api/modules/export/pdf', { ...base, ...head, markdown: state.markdown, preview: true }) // a preview is not kept in My Files
        if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current)
        pdfUrl.current = URL.createObjectURL(blob)
        setView({ pdf: pdfUrl.current, blob, name })
      } else {
        setView({ markdown: state.markdown })
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!initialPage && !started.current) { started.current = true; draw(doc) }
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'end' }) }, [chat, thinking])

  const download = async () => {
    setBusy(true); setError('')
    try {
      if (kind === 'page') {
        saveBlob(new Blob([view.page.html], { type: 'text/html' }), view.page.name || 'prism_page.html')
      } else {
        const ids = { ...(isUuid(source?.conversationId) ? { conversationId: source.conversationId } : {}), ...(isUuid(source?.messageId) ? { messageId: source.messageId } : {}) }
        const body = kind === 'pptx' ? { ...base, ...ids, plan: doc.plan, pictures: sendPics() } : { ...base, ...ids, markdown: doc.markdown, model: source?.model }
        const { blob, name, kept } = await postBlob(`/api/modules/export/${kind}`, body)
        saveBlob(blob, name || `prism_answer.${EXT[kind]}`)
        if (kept) { onKept?.(kept); setNote(`Saved to My Files as ${kept.name || 'a copy'}.`) }
      }
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  const setShared = async (on) => {
    const page = view?.page
    if (!page?.id) { setError('Sharing needs migration 013 (npm run migrate --prefix server)'); return }
    setBusy(true); setError('')
    try {
      const r = await postJson(`/api/modules/export/artifacts/${page.id}/share`, { on })
      setView({ page: { ...page, shared: on } })
      if (on) { const link = shareLink(r.token); setNote(await copy(link) ? 'Link copied. Colleagues signed in to Prism can open it.' : link) }
      else setNote('The link no longer works.')
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  const send = async (text) => {
    const ask = text.trim()
    if (!ask || sending.current) return
    sending.current = true
    setDraft('')
    const history = chat.filter((m) => m.role === 'user' && m.ok !== false).map((m) => m.text)
    setChat((c) => [...c, { role: 'user', text: ask }])
    setThinking(true)
    try {
      if (/^design it again from scratch$/i.test(ask) && kind === 'page') {
        await draw(doc, { fresh: true })
        setChat((c) => [...c, { role: 'prism', text: 'Designed again from the answer.' }])
        return
      }
      const r = await postJson('/api/modules/export/revise', { kind, instruction: ask, history, ...base, state: doc, artifactId: view?.page?.id, pictures: canPicture ? sendPics() : [] })
      setChat((c) => [...c, { role: 'prism', text: r.reply, failed: !r.ok }])
      if (!r.ok) return
      setDoc(r.state)
      if (kind === 'page') setView((v) => ({ page: { ...v.page, html: r.html } }))
      else await draw(r.state)
    } catch (err) {
      setChat((c) => [...c, { role: 'prism', text: err.message, failed: true }])
    } finally {
      sending.current = false
      setThinking(false)
    }
  }

  const addPictures = async (files) => {
    const list = [...(files || [])].filter((f) => f.type.startsWith('image/'))
    if (!list.length) return
    setError('')
    let next = [...pictures]
    for (const f of list) {
      if (next.length >= MAX_PICTURES) { setError(`Up to ${MAX_PICTURES} pictures`); break }
      try {
        const shrunk = await shrinkPhoto(f)
        let n = 1; while (next.some((p) => p.id === `p${n}`)) n++
        next = [...next, { id: `p${n}`, caption: captionFromName(f.name), ...shrunk, placed: false }]
      } catch { setError(`Could not read ${f.name}`) }
    }
    setPictures(next)
  }
  const place = (p) => {
    setPictures((list) => list.map((x) => (x.id === p.id ? { ...x, placed: true } : x)))
    send(`Place picture ${p.id}${p.caption ? ` ("${p.caption}")` : ''} where it fits best.`)
  }
  const dropPicture = (p) => {
    setPictures((list) => list.filter((x) => x.id !== p.id))
    if (p.placed) send(`Take out picture ${p.id}.`)
  }

  const page = view?.page
  return (
    <div className="page-panel-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="page-panel" role="dialog" aria-label={`${KIND_LABEL[kind]} made from an answer`}>
        <div className="page-panel-bar">
          <strong>{KIND_LABEL[kind]}</strong>
          <span className="page-panel-note small">
            {error ? <span className="error-text">{error}</span>
              : note || (loading ? 'Making it…' : kind === 'page' ? (page?.shared ? 'Shared by link · kept in Artifacts' : 'A snapshot of the answer, not live data. Kept in Artifacts.') : 'A preview of the file. Nothing is saved until you download it.')}
          </span>
          {source && <button type="button" className={`action-btn${chatOpen ? ' on' : ''}`} onClick={() => setChatOpen((o) => !o)} title="Ask for changes in a small chat">✎ Redesign</button>}
          {kind === 'page' && page && (page.shared
            ? <button type="button" className="action-btn on" onClick={() => setShared(false)} disabled={busy}>🔗 Stop sharing</button>
            : <button type="button" className="action-btn" onClick={() => setShared(true)} disabled={busy} title="Copies a link that colleagues signed in to Prism can open">🔗 Share</button>)}
          {kind === 'page' && page && <button type="button" className="action-btn" onClick={() => frame.current?.contentWindow?.postMessage('prism-print', '*')} title="Opens the print dialog: choose Save as PDF">⬇ PDF</button>}
          <button type="button" className="action-btn primary" onClick={download} disabled={busy || loading || !view}>⬇ Download {EXT[kind] === 'html' ? 'page' : `.${EXT[kind]}`}</button>
          <button type="button" className="action-btn" onClick={onClose}>Close</button>
        </div>
        <div className="xp-body">
          <div className="xp-view">
            {loading && <div className="xp-loading"><PrismSpinner size={72} />{kind === 'page' || kind === 'pptx' ? 'Reading the answer and designing it…' : 'Making it…'}</div>}
            {!loading && view && (
              kind === 'page' ? <iframe className="page-panel-frame" title={page.name} ref={frame} sandbox="allow-scripts allow-modals" srcDoc={page.html} />
                : kind === 'pdf' ? <iframe className="page-panel-frame" title="PDF preview" src={view.pdf} />
                  : kind === 'xlsx' ? <SheetPreview sheets={view.sheets} />
                    : kind === 'pptx' ? <SlidePreview slides={view.slides} colors={view.colors} pictures={pictures} />
                      : kind === 'docx' && view.docx ? <DocxBlob blob={view.docx} />
                        : <DocPreview title={doc.title || source?.title} question={doc.showQuestion === false ? '' : source?.question} markdown={view.markdown} />
            )}
          </div>
          {chatOpen && source && (
            <aside className="xp-chat" aria-label="Ask for changes">
              <div className="xp-chat-head"><strong>Redesign</strong><button type="button" className="link-btn" onClick={() => setChatOpen(false)}>Hide</button></div>
              <div className="xp-chat-log">
                {chat.length === 0 && <p className="xp-chat-hint">Say what to change, for example: {SUGGEST[kind][1].toLowerCase()}. Prism changes only the {KIND_LABEL[kind].toLowerCase()}, using the figures in the answer.</p>}
                {chat.map((m, i) => <p key={i} className={`xp-msg ${m.role}${m.failed ? ' failed' : ''}`}>{m.text}</p>)}
                {thinking && <p className="xp-msg prism thinking">Changing it…</p>}
                <span ref={chatEnd} />
              </div>
              {canPicture && (
                <div className="xp-pics">
                  {pictures.map((p) => (
                    <div key={p.id} className="xp-pic">
                      <img src={p.data} alt="" />
                      <input value={p.caption} maxLength={120} placeholder="Caption" disabled={thinking}
                        onChange={(e) => setPictures((list) => list.map((x) => (x.id === p.id ? { ...x, caption: e.target.value } : x)))} />
                      {!p.placed && <button type="button" className="xp-chip" disabled={thinking} onClick={() => place(p)}>Place</button>}
                      <button type="button" className="link-btn" disabled={thinking} onClick={() => dropPicture(p)} title="Remove this picture">✕</button>
                    </div>
                  ))}
                  <button type="button" className="xp-chip" disabled={thinking || pictures.length >= MAX_PICTURES} onClick={() => fileInput.current?.click()}>🖼 Add picture</button>
                  <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple hidden onChange={(e) => { addPictures(e.target.files); e.target.value = '' }} />
                  <p className="xp-pic-note">Only photos Akanksha may use. Photos of children need consent.</p>
                </div>
              )}
              <div className="xp-chips">{SUGGEST[kind].map((s) => <button key={s} type="button" className="xp-chip" disabled={thinking} onClick={() => send(s)}>{s}</button>)}</div>
              <form className="xp-chat-form" onSubmit={(e) => { e.preventDefault(); send(draft) }}>
                <textarea value={draft} rows={2} maxLength={1000} placeholder="What should change?" disabled={thinking}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(draft) } }} />
                <button type="submit" className="action-btn primary" disabled={thinking || !draft.trim()}>Send</button>
              </form>
            </aside>
          )}
        </div>
      </div>
    </div>
  )
}
