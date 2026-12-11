import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GUTTER, ROW_H, cellText, colLetter, layoutSheet } from './sheetGrid.js'

function noteFor(sheet) {
  if (!sheet) return ''
  const shown = sheet.rows?.length || 0
  const bits = []
  if (sheet.cut || (sheet.total > shown && shown > 0)) {
    const rows = sheet.headerCount ? shown - 1 : shown
    const total = sheet.headerCount ? sheet.total - 1 : sheet.total
    bits.push(`Showing the first ${rows} of ${total} rows`)
  }
  if (sheet.colsCut) bits.push('the first 40 columns')
  if (!bits.length) return ''
  return `${bits.join(', ')}. Download the file for the rest.`
}

function cellStyle(cell) {
  if (!cell || typeof cell !== 'object') return undefined
  const style = {}
  if (cell.b) style.fontWeight = 700
  if (cell.i) style.fontStyle = 'italic'
  if (cell.c) style.color = cell.c
  if (cell.f) style.background = cell.f
  return Object.keys(style).length ? style : undefined
}

function alignOf(cell, columnNumeric, isHeader) {
  const set = cell && typeof cell === 'object' ? cell.a : ''
  if (set === 'right' || set === 'center' || set === 'left') return set === 'left' ? '' : set
  if (!isHeader && columnNumeric) return 'right'
  return ''
}

export default function SheetGrid({ sheets, header = false }) {
  const [tab, setTab] = useState(0)
  const scroller = useRef(null)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const [extraRows, setExtraRows] = useState(0)
  const list = Array.isArray(sheets) ? sheets : []
  const index = Math.min(tab, Math.max(list.length - 1, 0))
  const sheet = list[index]

  useEffect(() => {
    const el = scroller.current
    const view = el?.parentElement
    if (!el || !view) return undefined
    // Width comes from the frame, not the scroller: the table can be wider than the frame, and
    // measuring the scroller then locks the columns to that wider size.
    const measure = () => {
      const w = view.clientWidth
      const h = el.clientHeight
      setRoom((prev) => (Math.abs(prev.w - w) < 2 && Math.abs(prev.h - h) < 2 ? prev : { w, h }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(view)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [index, list.length])

  useEffect(() => {
    setExtraRows(0)
    const el = scroller.current
    if (el) { el.scrollTop = 0; el.scrollLeft = 0 }
  }, [index, sheet?.rows?.length])

  const model = useMemo(() => (sheet ? layoutSheet(sheet, room, { header }) : null), [sheet, room, header])

  // Empty rows fill the leftover space. Floor keeps the grid inside the scroller so a
  // short remainder does not grow a scrollbar. Wrapped data rows are already in the height.
  useLayoutEffect(() => {
    const el = scroller.current
    const table = el?.querySelector('.sheet-grid')
    if (!el || !table || extraRows >= 80) return
    const gap = el.clientHeight - table.offsetHeight
    const add = Math.floor(gap / ROW_H)
    if (add > 0) setExtraRows((n) => Math.min(80, n + add))
    else if (gap < -2 && extraRows > 0) setExtraRows((n) => Math.max(0, n - 1))
  }, [model, extraRows, index])
  if (!sheet || !model) return <div className="xp-empty">This workbook has no sheets.</div>
  const note = noteFor(header ? { ...sheet, headerCount: true } : sheet)
  const rows = extraRows
    ? [...model.rows, ...Array.from({ length: extraRows }, () => model.widths.map(() => ''))]
    : model.rows
  const contentW = GUTTER + model.widths.reduce((n, w) => n + w, 0)
  // A sheet that fits the frame uses percentages, so a later resize scales the columns
  // instead of keeping the first pixel width and opening a scrollbar.
  const fits = room.w === 0 || contentW <= room.w + 1
  const tableWidth = fits && room.w > 0 ? '100%' : contentW
  const colWidth = (w) => (fits ? `${(w / contentW) * 100}%` : w)

  return (
    <div className="sheet-view">
      <div className="sheet-scroll" ref={scroller}>
        <table className="sheet-grid" style={{ width: tableWidth }}>
          <colgroup>
            <col style={{ width: colWidth(GUTTER) }} />
            {model.widths.map((w, i) => <col key={i} style={{ width: colWidth(w) }} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="sheet-corner" />
              {model.widths.map((_, i) => <th key={i}>{colLetter(i)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className={header && r === 0 ? 'sheet-head' : ''}>
                <th className={r >= model.dataRows ? 'sheet-quiet' : ''}>{r + 1}</th>
                {row.map((cell, c) => {
                  const text = cellText(cell)
                  const align = alignOf(cell, model.numeric[c], header && r === 0)
                  return (
                    <td key={c} className={[align, c >= model.dataCols || r >= model.dataRows ? 'sheet-quiet' : ''].filter(Boolean).join(' ') || undefined} style={cellStyle(cell)} title={text.length > 24 ? text : undefined}>
                      {text}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className="sheet-more">{note}</p>}
      <div className="sheet-tabs" role="tablist" aria-label="Worksheets">
        {list.map((s, i) => (
          <button key={`${s.name || 'Sheet'}-${i}`} type="button" role="tab" aria-selected={i === index} className={i === index ? 'on' : ''} onClick={() => setTab(i)}>{s.name || `Sheet ${i + 1}`}</button>
        ))}
      </div>
    </div>
  )
}
