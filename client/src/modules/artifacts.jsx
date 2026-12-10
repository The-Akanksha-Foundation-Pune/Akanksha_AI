import { useEffect, useState } from 'react'
import { DECK_THEMES } from './export.jsx'
import ExportPanel from './exportPanel.jsx'

// Artifacts (user request, 9 Dec 2026): web pages made from answers. "Open as page" / "Download page" under an
// answer make one (server: export/page.js) and the server keeps it; this file has the panel that shows a page and
// the sidebar's Artifacts page that lists them. A page is shown in a sandboxed frame: its own script may sort and
// filter tables, but it cannot reach Prism, cookies or the network.

const headerInfo = (res) => ({
  id: Number(res.headers.get('X-Artifact-Id')) || null,
  shared: res.headers.get('X-Artifact-Shared') === '1',
  name: res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'prism_page.html',
})

async function fetchArtifact(id) {
  const res = await fetch(`/api/modules/export/artifacts/${id}`)
  if (!res.ok) {
    const e = await res.json().catch(() => ({}))
    throw new Error(e.error || `Could not open it (${res.status})`)
  }
  return { ...headerInfo(res), html: await res.text() }
}

export function saveHtml({ html, name }) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

const shareLink = (token) => `${window.location.origin}${import.meta.env.BASE_URL}api/modules/export/page/shared/${token}`

async function setShared(id, on) {
  const res = await fetch(`/api/modules/export/artifacts/${id}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || `Could not change sharing (${res.status})`)
  return body
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

const when = (at) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const swatch = (theme) => (DECK_THEMES.find((t) => t.id === theme) || DECK_THEMES[0]).swatch

function ArtifactCard({ a, onOpen, onRemoved, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const sw = swatch(a.theme)
  const act = async (fn) => { setBusy(true); setNote(''); try { await fn() } catch (e) { setNote(e.message) } finally { setBusy(false) } }
  return (
    <article className="artifact-card">
      <button type="button" className="artifact-thumb" onClick={() => onOpen(a)} style={{ background: `linear-gradient(135deg, ${sw[0]}, ${sw[2]})` }} aria-label={`Open ${a.title}`}>
        <span className="artifact-bars">{sw.map((c, i) => <i key={i} style={{ background: c, height: `${30 + i * 16}%` }} />)}</span>
        <span className="artifact-layout">{a.layout}</span>
      </button>
      <div className="artifact-body">
        <h2>{a.title}</h2>
        {a.question && <p className="artifact-q">{a.question}</p>}
        <p className="artifact-meta">{when(a.createdAt)}{a.database ? ` · ${a.database}` : ''}{a.planned ? '' : ' · built without the model'}{a.shared ? ' · shared' : ''}</p>
        {note && <p className="artifact-meta">{note}</p>}
        <div className="artifact-actions">
          <button type="button" className="action-btn primary" onClick={() => onOpen(a)} disabled={busy}>Open</button>
          <button type="button" className="action-btn" disabled={busy} onClick={() => act(async () => saveHtml(await fetchArtifact(a.id)))}>⬇ Page</button>
          {a.shared
            ? <>
                <button type="button" className="action-btn" disabled={busy} onClick={() => act(async () => setNote(await copy(shareLink(a.token)) ? 'Link copied' : shareLink(a.token)))}>Copy link</button>
                <button type="button" className="action-btn" disabled={busy} onClick={() => act(async () => { await setShared(a.id, false); onChanged({ ...a, shared: false, token: null }) })}>Stop sharing</button>
              </>
            : <button type="button" className="action-btn" disabled={busy} onClick={() => act(async () => { const r = await setShared(a.id, true); onChanged({ ...a, shared: true, token: r.token }); setNote(await copy(shareLink(r.token)) ? 'Link copied' : shareLink(r.token)) })}>🔗 Share</button>}
          <button type="button" className="action-btn" disabled={busy} onClick={() => act(async () => {
            if (!window.confirm('Remove this artifact? Its shared link will stop working.')) return
            const r = await fetch(`/api/modules/export/artifacts/${a.id}`, { method: 'DELETE' })
            if (!r.ok) throw new Error('Could not remove it')
            onRemoved(a.id)
          })}>Remove</button>
        </div>
      </div>
    </article>
  )
}

/** The sidebar's Artifacts page: the person's own pages, newest first. */
export default function ArtifactsPage({ onClose }) {
  const [list, setList] = useState(null)
  const [enabled, setEnabled] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)

  useEffect(() => {
    let live = true
    fetch('/api/modules/export/artifacts').then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!live) return
      if (!r.ok) setError(d.error || 'Could not load your artifacts')
      else { setEnabled(d.enabled !== false); setList(d.artifacts || []) }
    }).catch(() => live && setError('Could not load your artifacts'))
    return () => { live = false }
  }, [])

  const openOne = async (a) => {
    setError('')
    try { setOpen(await fetchArtifact(a.id)) } catch (e) { setError(e.message) }
  }
  const changed = (a) => setList((l) => l.map((x) => (x.id === a.id ? a : x)))

  return (
    <div className="guide-page artifacts-page">
      <div className="guide-head">
        <div>
          <h1>Artifacts</h1>
          <p className="guide-lead">Pages you made from answers with "Open as page" or "Download page". Each one shows what the records said when it was made. Open, download, print to PDF or share a link with colleagues who use Prism.</p>
        </div>
        <button type="button" className="action-btn" onClick={onClose}>Back to chat</button>
      </div>
      {error && <div className="error-text">{error}</div>}
      {!enabled && <div className="guide-card wide"><p className="guide-about">Artifacts are not switched on yet: an admin needs to run the database update (migration 013).</p></div>}
      {enabled && list && list.length === 0 && <div className="guide-card wide"><p className="guide-about">Nothing here yet. Under any answer, choose "Open as page" to make one.</p></div>}
      <div className="artifact-grid">
        {(list || []).map((a) => <ArtifactCard key={a.id} a={a} onOpen={openOne} onChanged={changed} onRemoved={(id) => setList((l) => l.filter((x) => x.id !== id))} />)}
      </div>
      {open && <ExportPanel kind="page" source={null} initialPage={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
