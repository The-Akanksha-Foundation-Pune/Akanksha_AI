// Pull Markdown tables (and light prose) out of a report for Excel / Sheets.
import { marked } from 'marked';

const cellText = (tokens) => {
  const walk = (list) => {
    let s = '';
    for (const t of list || []) {
      if (t.type === 'text' || t.type === 'escape') s += t.text || '';
      else if (t.type === 'codespan') s += t.text || '';
      else if (t.tokens) s += walk(t.tokens);
      else if (t.text) s += t.text;
    }
    return s;
  };
  return walk(tokens).replace(/\s+/g, ' ').trim();
};

/** @returns {{ name: string, rows: string[][] }[]} */
export function markdownTables(markdown, { title = 'Data' } = {}) {
  const tokens = marked.lexer(String(markdown || ''));
  const sheets = [];
  let notes = [];
  let tableIndex = 0;
  let pendingHeading = '';

  for (const t of tokens) {
    if (t.type === 'heading') {
      pendingHeading = cellText(t.tokens) || t.text || '';
      if (pendingHeading) notes.push(pendingHeading);
    } else if (t.type === 'paragraph' || t.type === 'list') {
      if (t.type === 'paragraph') {
        const line = cellText(t.tokens);
        if (line) notes.push(line);
      } else {
        for (const item of t.items || []) {
          const line = cellText(item.tokens?.[0]?.tokens || item.tokens) || String(item.text || '').trim();
          if (line) notes.push((t.ordered ? `${(item.raw && '') || ''}• ` : '• ') + line);
        }
      }
    } else if (t.type === 'table') {
      tableIndex += 1;
      const header = (t.header || []).map((c) => cellText(c.tokens));
      const rows = [header];
      for (const row of t.rows || []) rows.push(row.map((c) => cellText(c.tokens)));
      const name = (pendingHeading || (tableIndex === 1 ? title : `Table ${tableIndex}`))
        .replace(/[\\/*?:\[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 31) || `Table ${tableIndex}`;
      sheets.push({ name, rows });
      pendingHeading = '';
    }
  }

  if (!sheets.length) {
    // No table: one sheet with the title and note lines so Excel/Sheets still open something useful.
    const rows = [['Content']];
    if (title) rows.push([title]);
    for (const line of notes) rows.push([line]);
    if (rows.length === 1) rows.push([String(markdown || '').slice(0, 5000)]);
    sheets.push({ name: String(title || 'Sheet1').slice(0, 31) || 'Sheet1', rows });
  } else if (notes.length && sheets.length === 1) {
    // Keep a short Notes sheet when there was prose around a single table.
    const prose = notes.filter((n) => n !== sheets[0].name);
    if (prose.length) sheets.push({ name: 'Notes', rows: [['Note'], ...prose.map((n) => [n])] });
  }

  // Excel sheet names must be unique.
  const seen = new Map();
  for (const s of sheets) {
    let base = s.name || 'Sheet';
    let n = seen.get(base) || 0;
    if (n) s.name = `${base.slice(0, 28)}_${n + 1}`.slice(0, 31);
    seen.set(base, n + 1);
  }
  return sheets;
}

export const safeFileName = (s, fallback = 'report') => (
  String(s || fallback).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || fallback
);
