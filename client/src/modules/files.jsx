import { useEffect, useRef, useState } from 'react'
import FileViewer from './fileViewers.jsx'

// My Files: Word and slides downloads are kept for the signed-in person. The list,
// preview, rename and delete all talk to /api/modules/files. The bytes stay on the
// server; this page only receives names and sizes until a preview or download.

const FORMATS = [
  ['pptx', 'PowerPoint'],
  ['docx', 'Word'],
  ['pdf', 'PDF'],
  ['xlsx', 'Excel'],
  ['csv', 'CSV'],
  ['txt', 'Text'],
  ['md', 'Markdown'],
]
const STATUS = { generated: 'Generated', downloaded: 'Downloaded', available: 'Available', expired: 'Expired' }
const VIEW_KEY = 'akanksha_ai_files_view'

const when = (at) => (at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—')
const sizeOf = (n) => {
  const b = Number(n) || 0
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10 * 1024 ? 1 : 0)} KB`
  return `${(b / (1024 * 1024)).toFixed(1)} MB`
}

export async function downloadStoredFile(id, fallbackName) {
  const res = await fetch(`/api/modules/files/${id}/download`)
  if (!res.ok) {
    const e = await res.json().catch(() => ({}))
    throw new Error(e.error || `Download failed (${res.status})`)
  }
  const blob = await res.blob()
  const header = res.headers.get('Content-Disposition') || ''
  const star = header.match(/filename\*=UTF-8''([^;]+)/)?.[1]
  const plain = header.match(/filename="([^"]+)"/)?.[1]
  const name = (star ? decodeURIComponent(star) : plain) || fallbackName || 'file'
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return name
}

function Icon({ format }) {
  return <span className={`file-icon ${format || ''}`} aria-hidden="true">{(format || '?').slice(0, 4)}</span>
}

function FileMenu({ file, onPreview, onDownload, onOpenChat, onRename, onDelete }) {
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState(null)
  const ref = useRef(null)
  const btnRef = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => {
      if (e.key === 'Escape' || (e.type === 'mousedown' && !ref.current?.contains(e.target))) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [open])
  const toggle = () => {
    if (open) { setOpen(false); return }
    const rect = btnRef.current?.getBoundingClientRect()
    if (!rect) return
    const spaceBelow = window.innerHeight - rect.bottom
    const upward = spaceBelow < 220 && rect.top > spaceBelow
    setPlace(upward
      ? { right: Math.max(8, window.innerWidth - rect.right), bottom: window.innerHeight - rect.top + 4 }
      : { right: Math.max(8, window.innerWidth - rect.right), top: rect.bottom + 4 })
    setOpen(true)
  }
  const run = (fn) => { setOpen(false); fn() }
  return (
    <span className="file-menu" ref={ref}>
      <button type="button" ref={btnRef} className="action-btn icon" aria-haspopup="menu" aria-expanded={open} aria-label={`Actions for ${file.name}`} title="Actions" onClick={toggle}>⋯</button>
      {open && (
        <div className="file-menu-pop" style={place} role="menu">
          <button type="button" role="menuitem" onClick={() => run(onPreview)} disabled={file.status === 'expired'}>Preview</button>
          <button type="button" role="menuitem" onClick={() => run(onDownload)} disabled={file.status === 'expired'}>Download</button>
          <button type="button" role="menuitem" onClick={() => run(onOpenChat)} disabled={!file.conversationId}>Open chat</button>
          <button type="button" role="menuitem" onClick={() => run(onRename)}>Rename</button>
          <button type="button" role="menuitem" className="danger" onClick={() => run(onDelete)}>Delete</button>
        </div>
      )}
    </span>
  )
}

export default function FilesPage({ onOpenChat }) {
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [format, setFormat] = useState('')
  const [sort, setSort] = useState('newest')
  const [pageSize, setPageSize] = useState(10)
  const [page, setPage] = useState(1)
  const [view, setView] = useState(() => { try { return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list' } catch { return 'list' } })
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState(null)
  const [preview, setPreview] = useState(null)
  const [rename, setRename] = useState(null)
  const [remove, setRemove] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => { setPage(1) }, [query, format, sort, pageSize])

  const load = () => {
    const params = new URLSearchParams({ sort, page: String(page), pageSize: String(pageSize) })
    if (query) params.set('q', query)
    if (format) params.set('format', format)
    return fetch(`/api/modules/files?${params}`).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not load your files')
      return d
    })
  }

  useEffect(() => {
    let live = true
    setError('')
    load().then((d) => { if (live) setData(d) }).catch((err) => { if (live) { setData({ files: [], total: 0, page: 1, pageSize }); setError(err.message) } })
    return () => { live = false }
  }, [query, format, sort, page, pageSize])

  useEffect(() => {
    if (!toast) return undefined
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const note = (text, kind = 'ok') => setToast({ text, kind })
  const files = data?.files || []
  const total = data?.total || 0
  const pages = Math.max(1, Math.ceil(total / pageSize))

  const download = async (file) => {
    try {
      await downloadStoredFile(file.id, file.name)
      note(`Downloaded ${file.name}`)
      setData((d) => d && ({ ...d, files: d.files.map((f) => (f.id === file.id ? { ...f, status: 'downloaded', lastDownloadedAt: new Date().toISOString() } : f)) }))
    } catch (err) { note(err.message, 'bad') }
  }

  const openPreview = async (file) => {
    setPreview({ file, loading: true })
    try {
      const r = await fetch(`/api/modules/files/${file.id}/preview`)
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.message || d.error || 'Could not preview this file')
      setPreview({ file, ...d, loading: false })
    } catch (err) {
      setPreview({ file, kind: 'unavailable', message: err.message, loading: false })
    }
  }

  const saveName = async () => {
    const name = rename?.name?.trim()
    if (!name) return
    setBusy(true)
    try {
      const r = await fetch(`/api/modules/files/${rename.file.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not rename')
      setData((cur) => cur && ({ ...cur, files: cur.files.map((f) => (f.id === d.file.id ? d.file : f)) }))
      setRename(null)
      note('Name updated')
    } catch (err) { note(err.message, 'bad') } finally { setBusy(false) }
  }

  const confirmDelete = async () => {
    setBusy(true)
    try {
      const r = await fetch(`/api/modules/files/${remove.id}`, { method: 'DELETE' })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not delete')
      setRemove(null)
      note('File deleted')
      const d2 = await load()
      setData(d2)
    } catch (err) { note(err.message, 'bad') } finally { setBusy(false) }
  }

  const chooseView = (next) => {
    setView(next)
    try { localStorage.setItem(VIEW_KEY, next) } catch { /* the choice is only for this visit */ }
  }

  const openFile = (file) => {
    if (file.status === 'expired') { note('This file is no longer available', 'bad'); return }
    openPreview(file)
  }

  const actions = (file) => (
    <FileMenu
      file={file}
      onPreview={() => openPreview(file)}
      onDownload={() => download(file)}
      onOpenChat={() => (file.conversationId ? onOpenChat(file.conversationId) : note('This chat is no longer available', 'bad'))}
      onRename={() => setRename({ file, name: file.name.replace(new RegExp(`\\.${file.format}$`, 'i'), '') })}
      onDelete={() => setRemove(file)}
    />
  )

  return (
    <div className="guide-page files-page">
      <div className="guide-head">
        <div>
          <h1>My Files</h1>
          <p className="guide-lead">Word, Excel, slides and PDF files you download from an answer stay here. Click a name to open it.</p>
        </div>
        <div className="files-view" role="group" aria-label="Layout">
          <button type="button" className={view === 'list' ? 'on' : ''} onClick={() => chooseView('list')}>List</button>
          <button type="button" className={view === 'grid' ? 'on' : ''} onClick={() => chooseView('grid')}>Grid</button>
        </div>
      </div>

      <div className="files-tools">
        <input className="files-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search files by name" />
        <select value={format} onChange={(e) => setFormat(e.target.value)} aria-label="File type">
          <option value="">All types</option>
          {FORMATS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select className="files-sort" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort files">
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
        </select>
      </div>

      <p className="files-count">{data ? `${total} file${total === 1 ? '' : 's'}` : 'Loading files…'}</p>
      {error && <div className="error-text">{error}</div>}

      {!data && !error && (
        <div className="files-skeleton" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="files-skel-row" />)}
        </div>
      )}

      {data && files.length === 0 && !error && (
        <div className="files-empty">
          <h2>{query || format ? 'No files match' : 'No files yet'}</h2>
          <p>{query || format ? 'Try a different name or type.' : 'Download an answer as Word, Excel, slides or PDF. Prism keeps that file here, tied to the chat it came from.'}</p>
        </div>
      )}

      {view === 'list' && files.length > 0 && (
        <div className="files-table-wrap">
          <table className="files-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Size</th>
                <th>Created</th>
                <th>Last downloaded</th>
                <th>Status</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {files.map((file) => (
                <tr key={file.id}>
                  <td>
                    <button type="button" className="files-open" onClick={() => openFile(file)} title={file.name} disabled={file.status === 'expired'}>
                      <Icon format={file.format} />
                      <span>{file.name}</span>
                    </button>
                  </td>
                  <td className="files-muted">{sizeOf(file.size)}</td>
                  <td className="files-muted">{when(file.createdAt)}</td>
                  <td className="files-muted">{when(file.lastDownloadedAt)}</td>
                  <td><span className={`file-status ${file.status}`}>{STATUS[file.status] || file.status}</span></td>
                  <td>{actions(file)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {view === 'grid' && files.length > 0 && (
        <div className="files-grid">
          {files.map((file) => (
            <article key={file.id} className="file-card">
              <header>
                <Icon format={file.format} />
                {actions(file)}
              </header>
              <button type="button" className="file-card-main" onClick={() => openFile(file)} disabled={file.status === 'expired'} title={file.name}>
                <h2>{file.name}</h2>
                <p>{file.formatLabel} · {sizeOf(file.size)}</p>
                <p>{when(file.createdAt)}</p>
              </button>
              {file.conversationId
                ? <button type="button" className="files-chat" onClick={() => onOpenChat(file.conversationId)}>{file.conversationTitle || 'Open chat'}</button>
                : <p>No chat</p>}
              <span className={`file-status ${file.status}`}>{STATUS[file.status] || file.status}</span>
            </article>
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="q-pager files-pager">
          <button type="button" className="action-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button type="button" className="action-btn" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
          <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} aria-label="Files per page">
            {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} per page</option>)}
          </select>
        </div>
      )}

      {preview && (
        <div className="modal-backdrop files-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) setPreview(null) }}>
          <div className={`modal files-preview ${preview.kind && !preview.loading ? `fv-${preview.kind}-modal` : ''}`} role="dialog" aria-modal="true" aria-labelledby="file-preview-title">
            <div className="modal-head">
              <h2 id="file-preview-title">{preview.file.name}</h2>
              <button type="button" className="icon-btn" onClick={() => setPreview(null)} aria-label="Close preview">✕</button>
            </div>
            {preview.loading && <p className="muted">Opening preview…</p>}
            {!preview.loading && <div className="fv-body"><FileViewer preview={preview} /></div>}
            {!preview.loading && preview.message && <p className="guide-about">{preview.message}</p>}
            {!preview.loading && preview.file.status !== 'expired' && <div className="settings-actions"><button type="button" className="action-btn primary" onClick={() => download(preview.file)}>Download</button></div>}
          </div>
        </div>
      )}

      {rename && (
        <div className="modal-backdrop files-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) setRename(null) }}>
          <form className="modal" role="dialog" aria-modal="true" aria-labelledby="file-rename-title" onSubmit={(e) => { e.preventDefault(); saveName() }}>
            <div className="modal-head"><h2 id="file-rename-title">Rename</h2></div>
            <p className="guide-about">This changes the name you see. The file itself is not edited.</p>
            <input className="tables-search" value={rename.name} onChange={(e) => setRename({ ...rename, name: e.target.value })} aria-label="File name" autoFocus />
            <div className="settings-actions">
              <button type="button" className="action-btn" onClick={() => setRename(null)}>Cancel</button>
              <button type="submit" className="action-btn primary" disabled={busy || !rename.name.trim()}>Save name</button>
            </div>
          </form>
        </div>
      )}

      {remove && (
        <div className="modal-backdrop files-modal" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setRemove(null) }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="file-delete-title">
            <div className="modal-head"><h2 id="file-delete-title">Delete this file?</h2></div>
            <p className="guide-about">{remove.name} will be removed from My Files and from storage. The answer in the chat stays.</p>
            <div className="settings-actions">
              <button type="button" className="action-btn" onClick={() => setRemove(null)} disabled={busy}>Cancel</button>
              <button type="button" className="action-btn primary" onClick={confirmDelete} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`files-toast ${toast.kind}`} role="status">{toast.text}</div>}
    </div>
  )
}
