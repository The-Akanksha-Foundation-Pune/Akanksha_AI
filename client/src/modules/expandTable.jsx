// Expand (⤢) on every Markdown table in an answer. The chat table is unchanged;
// the modal is a second view of the same cells, with copy and CSV download.
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

function cellText(cell) {
  return cell.innerText.replace(/\s+/g, ' ').trim()
}

function rowValues(tr) {
  const values = []
  for (const cell of tr.cells) {
    values.push(cellText(cell))
    for (let i = 1; i < (cell.colSpan || 1); i++) values.push('')
  }
  return values
}

function readTable(table) {
  const headRows = [...(table.tHead?.rows || [])]
  const bodyRows = [...table.tBodies].flatMap((body) => [...body.rows])
  if (headRows.length) return { header: rowValues(headRows[0]), rows: bodyRows.map(rowValues) }
  if (bodyRows[0] && [...bodyRows[0].cells].every((cell) => cell.tagName === 'TH')) {
    return { header: rowValues(bodyRows[0]), rows: bodyRows.slice(1).map(rowValues) }
  }
  return { header: null, rows: bodyRows.map(rowValues) }
}

function nearestTitle(wrap) {
  let el = wrap?.previousElementSibling
  while (el) {
    if (el.classList?.contains('table-expand')) { el = el.previousElementSibling; continue }
    if (/^H[1-4]$/.test(el.tagName)) {
      const text = el.textContent.replace(/\s+/g, ' ').trim()
      if (text) return text
    }
    if (el.tagName === 'P') {
      const text = el.textContent.replace(/\s+/g, ' ').trim()
      if (text && text.length <= 140) return text
    }
    break
  }
  return 'Table'
}

function csvCell(value) {
  const text = String(value ?? '')
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function asCsv(grid) {
  return grid.map((row) => row.map(csvCell).join(',')).join('\r\n')
}

function asTsv(grid) {
  return grid.map((row) => row.map((value) => String(value ?? '').replace(/[\t\r\n]/g, ' ')).join('\t')).join('\n')
}

function fileName(title) {
  const base = String(title || 'table').replace(/[^\w-]+/g, '_').slice(0, 60).replace(/^_+|_+$/g, '')
  return `${base || 'table'}.csv`
}

function chatFrame() {
  const chat = document.querySelector('.main')
  if (!chat) return { left: 24, top: 24, width: Math.max(280, window.innerWidth - 48), height: Math.max(240, window.innerHeight - 48) }
  const box = chat.getBoundingClientRect()
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

function TableModal({ title, grid, onClose }) {
  const dialogRef = useRef(null)
  const onCloseRef = useRef(onClose)
  const titleId = useId()
  const [copyNote, setCopyNote] = useState('')
  const [frame, setFrame] = useState(chatFrame)
  const header = grid[0] || []
  const body = grid.slice(1)

  useEffect(() => { onCloseRef.current = onClose })

  useEffect(() => {
    const place = () => setFrame(chatFrame())
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return undefined
    const focusable = () => [...dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled)
    dialog.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCloseRef.current(); return }
      if (e.key !== 'Tab') return
      const items = focusable()
      if (!items.length) { e.preventDefault(); return }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (e.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) { e.preventDefault(); last.focus() }
      } else if (active === last || !dialog.contains(active)) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [])

  const copy = () => {
    const text = asTsv(grid)
    const back = document.activeElement
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    area.remove()
    if (back instanceof HTMLElement) back.focus()
    if (ok) { setCopyNote('Copied'); return }
    navigator.clipboard?.writeText(text).then(() => setCopyNote('Copied')).catch(() => setCopyNote('Could not copy'))
  }

  const download = () => {
    const blob = new Blob([`\uFEFF${asCsv(grid)}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName(title)
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  return createPortal(
    <div className="table-modal-backdrop" onMouseDown={onClose}>
      <div className="table-modal-frame" style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}>
      <div
        ref={dialogRef}
        className="table-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="table-modal-head">
          <h2 id={titleId}>{title}</h2>
          <div className="table-modal-actions">
            <button type="button" className="action-btn" onClick={copy}>{copyNote || 'Copy'}</button>
            <button type="button" className="action-btn" onClick={download}>Download CSV</button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </div>
        <div className="table-modal-scroll">
          <table>
            {header.length > 0 && (
              <thead>
                <tr>{header.map((value, i) => <th key={i}>{value}</th>)}</tr>
              </thead>
            )}
            <tbody>
              {body.map((row, r) => (
                <tr key={r}>{row.map((value, c) => <td key={c}>{value}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      </div>
    </div>,
    document.body,
  )
}

export default function ExpandableTable({ children, node: _node, ...props }) {
  const wrapRef = useRef(null)
  const buttonRef = useRef(null)
  const [open, setOpen] = useState(null)

  const expand = () => {
    const table = wrapRef.current?.querySelector('table')
    if (!table) return
    const { header, rows } = readTable(table)
    const grid = header ? [header, ...rows] : rows
    setOpen({ title: nearestTitle(wrapRef.current), grid })
  }

  const close = () => {
    setOpen(null)
    buttonRef.current?.focus()
  }

  return (
    <div className="table-expand" ref={wrapRef}>
      <table {...props}>{children}</table>
      <button ref={buttonRef} type="button" className="table-expand-btn" aria-label="Expand table" title="Expand table" onClick={expand}>⤢</button>
      {open && <TableModal title={open.title} grid={open.grid} onClose={close} />}
    </div>
  )
}
