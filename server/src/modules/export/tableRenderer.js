// Every table is laid out here before it is drawn, for slides and for Word. The caller supplies the
// page size and the colours. This module decides widths, alignment, row height, page splits and
// whether the result still fits. It does not change the cell text.

export const SLIDE_W = 13.33;
export const SLIDE_H = 7.5;
export const SLIDE_MX = 0.7;
const FONT = 'Calibri';

export class TableLayoutError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TableLayoutError';
  }
}

const NUMBER_RE = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
const PERCENT_RE = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%$/;
const DATE_RE = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})$/;

const textOf = (value) => (value == null ? '' : String(value).trim());

/** One rectangular header and a body of the same width. Empty cells stay empty. */
export function normalizeTable(table) {
  const header = (table?.header || []).map(textOf);
  if (!header.length) throw new TableLayoutError('This table has no header row.');
  const width = header.length;
  const rows = (table?.rows || []).map((row) => {
    const cells = Array.from({ length: width }, (_, i) => textOf(row?.[i]));
    return cells;
  });
  const align = Array.from({ length: width }, (_, i) => table?.align?.[i] || '');
  return { header, rows, align };
}

function columnKind(header, cells, hint) {
  if (hint === 'right') return cells.every((c) => c === '' || PERCENT_RE.test(c)) && cells.some((c) => PERCENT_RE.test(c)) ? 'percent' : 'number';
  if (hint === 'center') return 'category';
  const filled = cells.filter((c) => c !== '');
  if (!filled.length) return 'text';
  if (filled.every((c) => PERCENT_RE.test(c))) return 'percent';
  if (filled.every((c) => NUMBER_RE.test(c))) return 'number';
  if (filled.every((c) => DATE_RE.test(c))) return 'date';
  const distinct = new Set(filled);
  if (distinct.size <= 8 && filled.every((c) => c.length <= 18) && filled.length >= 3) return 'category';
  return 'text';
}

/** Left for words, right for numbers and percentages, a short date stays left so it lines up with the header. */
export function alignColumns(table) {
  return table.header.map((header, i) => {
    const cells = table.rows.map((row) => row[i]);
    const kind = columnKind(header, cells, table.align[i]);
    const align = kind === 'number' || kind === 'percent' ? 'right' : table.align[i] === 'center' || kind === 'category' ? 'center' : 'left';
    return { kind, align };
  });
}

const LIMITS = {
  text: [1.35, 7.4],
  number: [0.85, 1.75],
  percent: [0.9, 1.65],
  date: [1.25, 2.2],
  category: [0.95, 2.7],
};

function charWidth(fontSize) {
  // a little wider than Calibri's average, so a wrapped line is given a tall enough row
  return (fontSize * 0.52) / 72;
}

const PAD_T = 0.06;
const PAD_R = 0.1;
const PAD_B = 0.06;
const PAD_L = 0.1;
const PAD = [PAD_T, PAD_R, PAD_B, PAD_L];
const PAD_X = PAD_L + PAD_R;

function contentWidth(header, cells, fontSize) {
  const longest = Math.max(header.length, ...cells.map((c) => c.length), 1);
  return longest * charWidth(fontSize) + PAD_X + 0.08;
}

/** Column widths from the text in that column, then fitted to the box. Not one ratio for every table. */
export function layoutColumns(table, columns, fontSize, tableW) {
  const needs = columns.map((col, i) => {
    const [min, max] = LIMITS[col.kind];
    const raw = contentWidth(table.header[i], table.rows.map((row) => row[i]), fontSize);
    return { ...col, min, max, need: Math.min(max, Math.max(min, raw)) };
  });
  const hundredths = Math.round(tableW * 100);
  let widths = needs.map((col) => col.need);
  const sum = widths.reduce((a, b) => a + b, 0);
  if (sum <= tableW) {
    const text = needs.map((col, i) => (col.kind === 'text' ? i : -1)).filter((i) => i >= 0);
    const share = text.length ? text : needs.map((_, i) => i);
    const base = share.reduce((a, i) => a + needs[i].need, 0) || 1;
    const extra = tableW - sum;
    share.forEach((i) => { widths[i] += extra * (needs[i].need / base); });
  } else {
    const slack = needs.map((col) => Math.max(0, col.need - col.min));
    const slackSum = slack.reduce((a, b) => a + b, 0);
    const over = sum - tableW;
    if (slackSum >= over - 0.001) {
      widths = needs.map((col, i) => col.need - over * (slack[i] / (slackSum || 1)));
    } else {
      const minSum = needs.reduce((a, col) => a + col.min, 0) || 1;
      widths = needs.map((col) => tableW * (col.min / minSum));
    }
  }
  const rounded = widths.map((w) => Math.floor(w * 100));
  let spare = hundredths - rounded.reduce((a, b) => a + b, 0);
  let grow = 0;
  rounded.forEach((w, i) => { if (needs[i].kind === 'text' && w >= rounded[grow]) grow = i; });
  rounded[grow] += spare;
  return rounded.map((n) => n / 100);
}

function linesFor(text, colW, fontSize) {
  const per = Math.max(4, Math.floor((colW - PAD_X) / charWidth(fontSize)));
  return String(text || ' ').split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(Math.max(part.length, 1) / per)), 0);
}

function heightFor(text, colW, fontSize) {
  const lines = linesFor(text, colW, fontSize);
  return Math.round((lines * (fontSize * 1.25 / 72) + 0.12) * 100) / 100;
}

export function rowHeights(table, colW, fontSize) {
  const header = Math.max(0.32, ...table.header.map((cell, i) => heightFor(cell, colW[i], fontSize)));
  const body = table.rows.map((row) => Math.max(0.3, ...row.map((cell, i) => heightFor(cell || ' ', colW[i], fontSize))));
  return { header: Math.round(header * 100) / 100, body: body.map((h) => Math.round(h * 100) / 100) };
}

function contentBox({ hasLead, hasCoverage, box }) {
  if (box) return { x: box.x, y: box.y, w: box.w, h: box.h };
  const x = SLIDE_MX;
  const w = Math.round((SLIDE_W - 2 * SLIDE_MX) * 100) / 100;
  const y = hasLead ? 2.2 : 1.7;
  const bottom = hasCoverage ? SLIDE_H - 1.2 : SLIDE_H - 0.72;
  return { x, y, w, h: Math.round((bottom - y) * 100) / 100 };
}

/** Split body rows so a row is never cut in half, and repeat the header on each slide. */
export function paginate(bodyHeights, headerH, room) {
  if (headerH >= room) throw new TableLayoutError('The table header does not fit on the slide.');
  const pages = [];
  let current = [];
  let used = headerH;
  bodyHeights.forEach((entry, index) => {
    if (headerH + entry.h > room + 0.001) throw new TableLayoutError('A row is too tall to fit on one slide. Shorten that cell or use fewer columns.');
    if (current.length && used + entry.h > room + 0.001) {
      pages.push(current);
      current = [];
      used = headerH;
    }
    current.push({ ...entry, index });
    used += entry.h;
  });
  if (current.length || !bodyHeights.length) pages.push(current);
  return pages;
}

// Rows get a little air, never more: a short page is a short table, not six rows stretched over the slide.
const MAX_ROW_AIR = 0.14;

function airFor(headerH, entries, room) {
  const content = headerH + entries.reduce((sum, entry) => sum + entry.h, 0);
  const extra = Math.max(0, room - content);
  return Math.min(MAX_ROW_AIR, Math.floor((extra / (entries.length + 1)) * 100) / 100);
}

function fillPage(headerH, entries, room, air = airFor(headerH, entries, room)) {
  const add = air;
  const header = Math.round((headerH + add) * 100) / 100;
  const rows = entries.map((entry) => Math.round((entry.h + add) * 100) / 100);
  const h = Math.round((header + rows.reduce((a, b) => a + b, 0)) * 100) / 100;
  return { header, rows, h };
}

/** Same number of pages as the greedy split, with the rows shared out evenly (9 + 8, not 11 + 6). */
export function balancePages(groups, headerH, room) {
  if (groups.length < 2) return groups;
  const all = groups.flat();
  const n = groups.length;
  const base = Math.floor(all.length / n);
  const even = [];
  let at = 0;
  for (let p = 0; p < n; p++) {
    const size = base + (p < all.length % n ? 1 : 0);
    even.push(all.slice(at, at + size));
    at += size;
  }
  const fits = even.length === groups.length && even.every((g) => headerH + g.reduce((s, e) => s + e.h, 0) <= room + 0.001);
  return fits ? even : groups;
}

const LINE = (color, pt = 0.75) => ({ type: 'solid', pt, color });
const NONE = { type: 'none' };

// Horizontal rules only (top, right, bottom, left): a grid of boxes is noise; the rows still read across.
export function stylePage(table, pageRows, columns, theme) {
  const ink = theme.ink;
  const white = theme.white || 'FFFFFF';
  const numeric = (c) => columns[c].kind === 'number' || columns[c].kind === 'percent';
  const header = table.header.map((text, c) => ({
    text,
    options: { bold: true, fill: { color: ink }, color: white, align: columns[c].align, valign: 'middle', margin: PAD, border: [NONE, NONE, LINE(ink, 1.5), NONE] },
  }));
  const last = pageRows.length - 1;
  const body = pageRows.map((row, n) => row.map((text, c) => ({
    text,
    options: {
      color: theme.text || ink,
      bold: numeric(c),
      align: columns[c].align,
      valign: 'middle',
      margin: PAD,
      border: [NONE, NONE, n === last ? LINE(ink, 1) : LINE(theme.line, 0.5), NONE],
      fill: { color: n % 2 ? theme.pale : white },
    },
  })));
  return [header, ...body];
}

export function validatePages(table, pages, box) {
  const problems = [];
  const seen = [];
  pages.forEach((page, p) => {
    const right = page.x + page.w;
    const bottom = page.y + page.h;
    if (page.x < SLIDE_MX - 0.02 || right > SLIDE_W - SLIDE_MX + 0.02) problems.push(`Page ${p + 1} runs outside the side margins.`);
    if (page.y < 1.45) problems.push(`Page ${p + 1} overlaps the title.`);
    if (bottom > box.y + box.h + 0.03) problems.push(`Page ${p + 1} overlaps the footer.`);
    const colSum = page.colW.reduce((a, b) => a + b, 0);
    if (Math.abs(colSum - page.w) > 0.02) problems.push(`Page ${p + 1} columns do not add up to the table width.`);
    const rowSum = page.rowH.reduce((a, b) => a + b, 0);
    if (Math.abs(rowSum - page.h) > 0.03) problems.push(`Page ${p + 1} rows do not fill the table.`);
    if (page.colW.some((w) => w < 0.4)) problems.push(`Page ${p + 1} has a column that is too narrow to read.`);
    if (page.fontSize < 9) problems.push(`Page ${p + 1} text is too small to read.`);
    if (page.header.some((cell, i) => cell !== table.header[i])) problems.push(`Page ${p + 1} is missing the header.`);
    seen.push(...page.rows);
  });
  const sameRow = (a, b) => a.length === b.length && a.every((cell, i) => cell === b[i]);
  if (seen.length !== table.rows.length) problems.push('The slides do not contain every row of the table.');
  else if (seen.some((row, i) => !sameRow(row, table.rows[i]))) problems.push('A row was changed or repeated while the table was split.');
  if (pages.length > 1) {
    const first = pages[0].colW.join(',');
    if (pages.some((page) => page.colW.join(',') !== first)) problems.push('Column widths change between continuation slides.');
  }
  return problems;
}

function fontFor(columnCount, attempt) {
  const base = columnCount <= 3 ? 14 : columnCount <= 5 ? 13 : columnCount <= 8 ? 11 : 10;
  return Math.max(9, base - attempt * 2);
}

function layoutOnce(table, options, fontSize) {
  const box = contentBox(options);
  const columns = alignColumns(table);
  const dataW = Math.round(box.w * 100) / 100;
  const colW = layoutColumns(table, columns, fontSize, dataW);
  const heights = rowHeights(table, colW, fontSize);
  const greedy = paginate(heights.body.map((h, index) => ({ h, index })), heights.header, box.h);
  const groups = balancePages(greedy, heights.header, box.h);
  // every page of one table gets the same spacing, set by its fullest page
  const air = Math.min(...groups.map((group) => airFor(heights.header, group, box.h)));
  const pages = groups.map((group, p) => {
    const filled = fillPage(heights.header, group, box.h, air);
    const rows = group.map((entry) => table.rows[entry.index]);
    const rowH = [filled.header, ...filled.rows];
    return {
      x: box.x,
      y: box.y,
      w: dataW,
      h: filled.h,
      colW,
      rowH,
      fontSize,
      fontFace: FONT,
      align: columns.map((col) => col.align),
      header: table.header,
      rows,
      cells: stylePage(table, rows, columns, options.theme),
      titleSuffix: groups.length > 1 ? ` (${p + 1} of ${groups.length})` : '',
    };
  });
  return { pages, problems: validatePages(table, pages, box) };
}

/**
 * Lay out one table into one or more slides. A failed check is run again at a smaller size.
 * If it still does not fit, this throws TableLayoutError instead of returning a broken table.
 */
/** The frame and grid to hand to addTable. The columns are the table's own columns. */
export function tableFrame(page) {
  return { x: page.x, y: page.y, w: page.w, h: page.h, rowH: page.rowH, colW: page.colW };
}

export const TableNormalizer = normalizeTable;
export const TableAlignmentEngine = alignColumns;
export const TableLayoutEngine = layoutColumns;
export const TablePaginationEngine = paginate;
export const TableStyleEngine = stylePage;
export const TableValidationEngine = validatePages;

export function renderTable(table, options) {
  const normal = normalizeTable(table);
  const theme = options.theme || { ink: '3A3050', pale: 'FFF9EE', line: 'E4E0EA', white: 'FFFFFF', text: '3A3050' };
  let last = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const laid = layoutOnce(normal, { ...options, theme }, fontFor(normal.header.length, attempt));
      if (!laid.problems.length) return { ...laid, rows: normal.rows.length };
      last = laid.problems;
    } catch (err) {
      if (err instanceof TableLayoutError) { last = [err.message]; continue; }
      throw err;
    }
  }
  throw new TableLayoutError(last[0] || 'This table does not fit on the slide.');
}

export const GlobalTableRenderer = renderTable;

// A4, the document default, and the margins docx.js already uses (1134 twips). Twips are the unit Word stores.
const TWIP = 1440;
export const DOC_PAGE_W = 11906;
export const DOC_PAGE_H = 16838;
export const DOC_MARGIN = 1134;
export const DOC_CONTENT_W = DOC_PAGE_W - 2 * DOC_MARGIN;
export const DOC_CONTENT_H = DOC_PAGE_H - 2 * DOC_MARGIN;

function fontForDocument(columnCount, attempt) {
  const base = columnCount <= 3 ? 11 : columnCount <= 5 ? 10 : columnCount <= 8 ? 9 : 8;
  return Math.max(8, base - attempt);
}

/**
 * Lay one table out for a Word page. Word repeats the header and keeps each row on one page;
 * a row that is taller than the page is refused rather than clipped.
 */
export function renderDocumentTable(table, options = {}) {
  const normal = normalizeTable(table);
  const total = options.widthTwips ?? DOC_CONTENT_W;
  const pageH = (options.heightTwips ?? DOC_CONTENT_H) / TWIP;
  const widthIn = total / TWIP;
  let last = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const fontSize = fontForDocument(normal.header.length, attempt);
    try {
      const columns = alignColumns(normal);
      const colW = layoutColumns(normal, columns, fontSize, widthIn);
      const heights = rowHeights(normal, colW, fontSize);
      const problems = [];
      if (heights.header > pageH - 0.3) problems.push('The table header does not fit on the page.');
      if (heights.body.some((h) => h > pageH - 0.3)) problems.push('A row is too tall to fit on one page. Shorten that cell or use fewer columns.');
      if (Math.abs(colW.reduce((a, b) => a + b, 0) - widthIn) > 0.04) problems.push('The columns do not add up to the page width.');
      const twips = colW.map((w) => Math.floor((w / widthIn) * total));
      let spare = total - twips.reduce((a, b) => a + b, 0);
      let grow = 0;
      columns.forEach((col, i) => { if (col.kind === 'text' && twips[i] >= twips[grow]) grow = i; });
      twips[grow] += spare;
      if (twips.some((w) => w < 560)) problems.push('A column is too narrow to read.');
      if (problems.length) { last = problems; continue; }
      return {
        header: normal.header,
        rows: normal.rows,
        align: columns.map((col) => col.align),
        colW,
        colTwips: twips,
        widthTwips: total,
        fontSize,
        rowTwips: [Math.round(heights.header * TWIP), ...heights.body.map((h) => Math.round(h * TWIP))],
      };
    } catch (err) {
      if (err instanceof TableLayoutError) { last = [err.message]; continue; }
      throw err;
    }
  }
  throw new TableLayoutError(last[0] || 'This table does not fit on the page.');
}
