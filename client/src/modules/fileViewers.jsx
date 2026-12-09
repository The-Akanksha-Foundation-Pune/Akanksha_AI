import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

// One viewer per file type in My Files (user request, 9 Dec 2026: "as per the doc type use the correct viewer").
// The server's /preview says which: pdf and docx are drawn here from the file's own bytes (?inline=1 is not a
// download), sheets and slides arrive already read (files/viewers.js), csv/md/text arrive as text.

const fileBytes = async (id) => {
  const r = await fetch(`/api/modules/files/${id}/download?inline=1`)
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not open this file')
  return r.blob()
}

// ---------- PDF: the browser's own viewer ----------
function PdfView({ file }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true, made = ''
    fileBytes(file.id).then((b) => { made = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); if (live) setUrl(made) }).catch((e) => live && setError(e.message))
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [file.id])
  if (error) return <p className="guide-about">{error}</p>
  if (!url) return <p className="muted fv-wait">Opening the PDF…</p>
  return <iframe className="fv-frame" title={file.name} src={url} />
}

// ---------- Word: drawn from the document itself, page by page ----------
function DocxView({ file }) {
  const body = useRef(null)
  const style = useRef(null)
  const [state, setState] = useState('loading')
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const [{ renderAsync }, blob] = await Promise.all([import('docx-preview'), fileBytes(file.id)])
        if (!live || !body.current) return
        await renderAsync(blob, body.current, style.current, { className: 'docx', inWrapper: true, ignoreLastRenderedPageBreak: true, breakPages: true, renderHeaders: true, renderFooters: true, useBase64URL: true })
        if (live) setState('ready')
      } catch (err) {
        console.warn('docx preview:', err)
        if (live) setState(err.message || 'Could not draw this document')
      }
    })()
    return () => { live = false }
  }, [file.id])
  // An A4 page is wider than a narrow window: shrink the pages to fit the width, as a PDF viewer does.
  const scroller = useRef(null)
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
  }, [state])
  return (
    <div className="fv-scroll fv-docx" ref={scroller}>
      {state === 'loading' && <p className="muted fv-wait">Opening the document…</p>}
      {state !== 'loading' && state !== 'ready' && <p className="guide-about">{state}. Download it to open it in Word.</p>}
      <div ref={style} />
      <div ref={body} />
    </div>
  )
}

// ---------- Excel: a grid with the sheet tabs ----------
const colLetter = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
function SheetsView({ sheets }) {
  const [tab, setTab] = useState(0)
  const sheet = sheets[tab] || sheets[0]
  if (!sheet) return <p className="guide-about">This workbook has no sheets.</p>
  const width = Math.max(sheet.cols.length, ...sheet.rows.map((r) => r.length))
  return (
    <div className="fv-sheet">
      <div className="fv-scroll">
        <table className="fv-grid">
          <colgroup><col style={{ width: 44 }} />{Array.from({ length: width }, (_, i) => <col key={i} style={{ width: sheet.cols[i] || 80 }} />)}</colgroup>
          <thead><tr><th />{Array.from({ length: width }, (_, i) => <th key={i}>{colLetter(i)}</th>)}</tr></thead>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r}>
                <th>{r + 1}</th>
                {Array.from({ length: width }, (_, c) => {
                  const cell = row[c] || {}
                  return <td key={c} title={cell.v && cell.v.length > 30 ? cell.v : undefined} style={{ fontWeight: cell.b ? 700 : undefined, fontStyle: cell.i ? 'italic' : undefined, color: cell.c, background: cell.f, textAlign: cell.a }}>{cell.v}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {(sheet.cut || sheet.colsCut) && <p className="fv-more">Showing the first {sheet.rows.length} of {sheet.total} rows{sheet.colsCut ? ' and the first 40 columns' : ''}. Download the file for all of it.</p>}
      </div>
      {sheets.length > 1 && (
        <div className="fv-tabs" role="tablist">
          {sheets.map((s, i) => <button key={s.name + i} type="button" role="tab" aria-selected={i === tab} className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{s.name}</button>)}
        </div>
      )}
    </div>
  )
}

// ---------- Slides: each slide drawn to scale from its shapes ----------
// Sizes are in EMU (914400 to the inch). The slide box uses container units, so 1cqw = 1% of the slide's width.
function SlideText({ text, W, scaleW }) {
  if (!text) return null
  const u = (emu) => `${(emu / W) * 100}cqw`
  const pt = (p) => `${(p * 12700 / W) * 100}cqw`
  let n = 0
  return (
    <div className="fv-tx" style={{ justifyContent: { top: 'flex-start', center: 'center', bottom: 'flex-end' }[text.anchor], padding: text.ins.map(u).join(' '), whiteSpace: text.wrap ? 'pre-wrap' : 'pre', writingMode: text.vert ? 'vertical-rl' : undefined }}>
      {text.paras.map((p, i) => {
        if (p.bu === '#') n += 1; else n = 0
        const size = p.runs.find((r) => r.s)?.s || p.s || 18
        return (
          <p key={i} style={{ textAlign: p.a, margin: 0, marginTop: p.sb ? pt(p.sb) : 0, marginBottom: p.sa ? pt(p.sa) : 0, paddingLeft: u(p.ml), textIndent: p.ind ? u(p.ind) : undefined, lineHeight: p.lh ? p.lh * 1.2 : 1.2, fontSize: pt(size * scaleW) }}>
            {p.bu && <span className="fv-bu">{p.bu === '#' ? `${n}.` : p.bu}</span>}
            {p.runs.length === 0 ? ' ' : p.runs.map((r, j) => (
              <span key={j} style={{ fontSize: r.s ? pt(r.s * scaleW) : undefined, fontWeight: r.b ? 700 : undefined, fontStyle: r.i ? 'italic' : undefined, textDecoration: r.u ? 'underline' : undefined, color: r.c, fontFamily: r.f ? `${JSON.stringify(r.f)}, Carlito, 'Segoe UI', sans-serif` : undefined }}>{r.t}</span>
            ))}
          </p>
        )
      })}
    </div>
  )
}

function Slide({ slide, W, H, index }) {
  const pct = (v, of) => `${(v / of) * 100}%`
  const place = (it) => ({ left: pct(it.x, W), top: pct(it.y, H), width: pct(it.w, W), height: pct(it.h, H), transform: [it.rot ? `rotate(${it.rot}deg)` : '', it.fh ? 'scaleX(-1)' : '', it.fv ? 'scaleY(-1)' : ''].join(' ').trim() || undefined })
  const edge = (l) => (l ? `${Math.max((l.w / W) * 100, 0.08)}cqw solid ${l.color}` : undefined)
  return (
    <figure className="fv-slide" style={{ aspectRatio: `${W} / ${H}`, background: slide.bg || '#fff' }} aria-label={`Slide ${index + 1}`}>
      {slide.items.map((it, i) => {
        if (it.type === 'pic') return <img key={i} className="fv-item" style={place(it)} src={it.src} alt={it.alt} />
        if (it.type === 'table') {
          const total = it.cols.reduce((a, b) => a + b, 0) || 1
          return (
            <div key={i} className="fv-item" style={{ ...place(it), height: 'auto' }}>
              <table className="fv-stable">
                <colgroup>{it.cols.map((c, k) => <col key={k} style={{ width: `${(c / total) * 100}%` }} />)}</colgroup>
                <tbody>
                  {it.rows.map((row, r) => (
                    <tr key={r} style={{ height: `${(row.h / W) * 100}cqw` }}>
                      {row.cells.map((cell, c) => (
                        <td key={c} colSpan={cell.span} rowSpan={cell.rows} style={{ background: cell.fill || undefined, borderTop: edge(cell.bd[0]), borderRight: edge(cell.bd[1]), borderBottom: edge(cell.bd[2]), borderLeft: edge(cell.bd[3]), verticalAlign: { top: 'top', center: 'middle', bottom: 'bottom' }[cell.anchor] }}>
                          <SlideText text={cell.text && { ...cell.text, ins: cell.ins }} W={W} scaleW={1} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (it.geom === 'line' || it.geom === 'straightConnector1') {
          return <div key={i} className="fv-item" style={{ ...place(it), borderTop: edge(it.line || { w: 12700, color: '#888' }), height: 0 }} />
        }
        const radius = it.geom === 'ellipse' ? '50%' : it.geom === 'roundRect' ? `${(Math.min(it.w, it.h) * it.r / W) * 100}cqw` : undefined
        return (
          <div key={i} className="fv-item fv-shape" style={{ ...place(it), background: it.fill || undefined, border: edge(it.line), borderRadius: radius }}>
            <SlideText text={it.text} W={W} scaleW={1} />
          </div>
        )
      })}
    </figure>
  )
}

function SlidesView({ deck }) {
  const [notes, setNotes] = useState(false)
  const hasNotes = deck.slides.some((s) => s.notes)
  return (
    <div className="fv-scroll fv-slides">
      {hasNotes && <label className="fv-notes-toggle"><input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> Show speaker notes</label>}
      {deck.slides.map((s, i) => (
        <div key={i} className="fv-slide-wrap">
          <Slide slide={s} W={deck.w} H={deck.h} index={i} />
          <div className="fv-slide-no">{i + 1} / {deck.total}</div>
          {notes && s.notes && <p className="fv-notes">{s.notes}</p>}
        </div>
      ))}
      {deck.total > deck.slides.length && <p className="fv-more">Showing the first {deck.slides.length} of {deck.total} slides.</p>}
      <p className="fv-more">A close drawing of the slides; animations and some effects show only in PowerPoint.</p>
    </div>
  )
}

// ---------- CSV: a table ----------
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') quoted = false; else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; if (rows.length >= 1000) break }
    else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}
function CsvView({ text }) {
  const rows = useMemo(() => parseCsv(text.replace(/^﻿/, '')), [text])
  const sheets = useMemo(() => [{ name: 'CSV', cols: [], rows: rows.map((r, i) => r.map((v) => ({ v, ...(i === 0 ? { b: 1, f: '#e8eef7' } : /^-?[\d,.]+%?$/.test(v.trim()) ? { a: 'right' } : {}) }))), total: rows.length, cut: rows.length >= 1000 }], [rows])
  return <SheetsView sheets={sheets} />
}

export default function FileViewer({ preview }) {
  const { file, kind } = preview
  if (kind === 'pdf') return <PdfView file={file} />
  if (kind === 'docx') return <DocxView file={file} />
  if (kind === 'sheets') return <SheetsView sheets={preview.sheets || []} />
  if (kind === 'slides') return <SlidesView deck={preview} />
  if (kind === 'csv') return <CsvView text={preview.text || ''} />
  if (kind === 'md') return <div className="fv-scroll fv-docx"><article className="fv-md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.text || ''}</ReactMarkdown></article></div>
  if (kind === 'text') return <pre className="file-preview-text">{preview.text}</pre>
  return null
}
