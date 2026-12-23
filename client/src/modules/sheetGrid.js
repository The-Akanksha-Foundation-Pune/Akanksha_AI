// Column sizes for the Excel preview. Widths come from the text, then empty columns and
// rows are added so the grid fills the preview instead of sitting in the top-left corner.

export const GUTTER = 46
export const ROW_H = 28 // padding 4 + 4, line 18, border 1, border-box
const COL_MIN = 72
const COL_MAX = 280
const EMPTY_COL = 96

export function colLetter(index) {
  let s = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

export function cellText(cell) {
  if (cell == null) return ''
  if (typeof cell === 'object') return cell.v == null ? '' : String(cell.v)
  return String(cell)
}

export function looksNumeric(value) {
  const s = String(value ?? '').trim()
  return s !== '' && /^[-+]?[$₹]?\s?[\d,]+(\.\d+)?%?$/.test(s)
}

function contentWidth(texts) {
  let longest = 0
  for (const text of texts) {
    for (const line of String(text).split('\n')) longest = Math.max(longest, line.length)
  }
  return Math.min(COL_MAX, Math.max(COL_MIN, Math.ceil(longest * 7.2 + 20)))
}

// room is the scroll area in pixels. Missing or zero means "not measured yet": size to the data only.
export function layoutSheet(sheet, room = {}, { header = false } = {}) {
  const data = Array.isArray(sheet?.rows) ? sheet.rows : []
  const dataCols = Math.max(1, ...data.map((row) => row.length), 1)
  const widths = Array.from({ length: dataCols }, (_, c) => contentWidth(data.map((row) => cellText(row[c]))))
  // One pixel stays for the grid's left border so a filled sheet does not open a horizontal scrollbar.
  const avail = Math.max(0, (room.w || 0) - GUTTER - (room.w ? 1 : 0))
  if (avail > 0) {
    let sum = widths.reduce((n, w) => n + w, 0)
    while (sum + EMPTY_COL <= avail && widths.length < dataCols + 16) {
      widths.push(EMPTY_COL)
      sum += EMPTY_COL
    }
    const rest = avail - widths.reduce((n, w) => n + w, 0)
    if (rest > 0) widths[widths.length - 1] += rest
  }
  const totalRows = Math.max(data.length, 1)
  const rows = []
  for (let r = 0; r < totalRows; r++) {
    const src = data[r] || []
    const line = []
    for (let c = 0; c < widths.length; c++) line.push(c < dataCols ? (src[c] ?? '') : '')
    rows.push(line)
  }
  const numeric = Array.from({ length: dataCols }, (_, c) => {
    const body = data.slice(header ? 1 : 0).map((row) => cellText(row[c])).filter((v) => v !== '')
    return body.length > 0 && body.every(looksNumeric)
  })
  return { widths, rows, dataCols, dataRows: data.length, numeric, header }
}
