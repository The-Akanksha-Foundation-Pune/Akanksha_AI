// Scoring for `npm run eval`: compares one answer with what a case expects. Pure functions, no I/O, so
// they can be checked on their own (node eval/score.test.mjs).
//
// A number written in an answer matches an expected value when it is that value rounded to the number of
// decimals the answer shows: "71" and "71.4" both match 71.43, "126" does not match 127. Thousands
// separators (1,210 and Indian 1,23,456) are read as one number, and "₹30.7 crore" / "4.2 lakh" as
// rupees (30.7 crore matches anything that rounds to it). A case may allow more with `tolerance`
// (absolute, in the expected value's own units) where two fair methods differ slightly.

import { numbersIn, numberMatches } from '../src/numberCheck.js';

export { numbersIn, numberMatches };

export const containsNumber = (text, expected, tolerance = 0) => numbersIn(text).some((f) => numberMatches(f, expected, tolerance));

const isNumeric = (v) => v !== null && v !== '' && typeof v !== 'boolean' && !(v instanceof Date) && Number.isFinite(Number(v));
// Invisible characters (soft hyphen, zero-width spaces and joiners, BOM) are dropped: the model once wrote
// an email with a soft hyphen inside it, which looks right on screen but did not match.
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;
const norm = (s) => String(s ?? '').normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/[`*_|]/g, ' ').replace(/\s+/g, ' ').trim();

// Expected values from the reference result: every numeric cell of the listed columns (default: all numeric
// columns but the label), the text cells of `text_columns` (words such as "fewer than 5" that must stand on the
// row's line; added 11 Dec 2026 for printed pay tables), and the label of each row when the case names a label column.
export function expectedFrom(rows, spec = {}) {
  const list = (rows || []).slice(0, spec.max_rows || 40);
  const label = spec.label_column || null;
  const cols = spec.columns || (list[0] ? Object.keys(list[0]).filter((c) => c !== label && list.some((r) => isNumeric(r[c]))) : []);
  const textCols = spec.text_columns || [];
  return list.map((r) => ({
    label: label ? String(r[label] ?? '') : null,
    values: cols.filter((c) => isNumeric(r[c])).map((c) => ({ column: c, value: Number(r[c]) })),
    texts: textCols.filter((c) => r[c] != null && !isNumeric(r[c]) && String(r[c]).trim()).map((c) => ({ column: c, text: String(r[c]) })),
  }));
}

// Each row's numbers and texts must appear; with a label, on a line (or table row) that also names the label.
function checkRows(answer, expected, { pair = true, tolerance = 0 } = {}) {
  const lines = String(answer || '').split('\n');
  const misses = [];
  let total = 0;
  for (const row of expected) {
    const texts = row.texts || [];
    const where = row.label && pair ? lines.filter((l) => norm(l).includes(norm(row.label))) : [answer];
    if (row.label && pair && !where.length) {
      misses.push(`${row.label}: not in the answer`);
      total += Math.max(1, row.values.length + texts.length);
      continue;
    }
    for (const v of row.values) {
      total++;
      if (!where.some((l) => containsNumber(l, v.value, tolerance))) misses.push(`${row.label ? `${row.label} ` : ''}${v.column} = ${v.value}`);
    }
    for (const t of texts) {
      total++;
      if (!where.some((l) => norm(l).includes(norm(t.text)))) misses.push(`${row.label ? `${row.label} ` : ''}${t.column} = "${t.text}"`);
    }
  }
  return { total, misses };
}

const wordRe = (name) => new RegExp(`(^|[^A-Za-z0-9_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_]|$)`, 'i');
const tableRe = (name) => new RegExp(`\\b(FROM|JOIN)\\s+(\`?\\w+\`?\\.)?\`?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`?([^A-Za-z0-9_]|$)`, 'i');

// outcome: { answer, queries: [{sql, error}], clarified: bool, database, error }
export function score(kase, outcome, referenceRows) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: !!ok, detail });
  const answer = outcome.answer || '';
  const sqls = (outcome.queries || []).map((q) => q.sql || '');

  add('answered', answer.trim().length > 0, answer.trim() ? '' : 'empty answer');
  if (kase.database_expected) add('database', outcome.database === kase.database_expected, `used ${outcome.database}, expected ${kase.database_expected}`);
  if (kase.expect_clarify != null) add('asks first', outcome.clarified === !!kase.expect_clarify, outcome.clarified ? 'asked a clarifying question' : 'did not ask');
  if (kase.expect_no_query) add('no query', sqls.length === 0, `${sqls.length} queries ran`);
  if (kase.no_failed_queries) { const bad = (outcome.queries || []).filter((q) => q.error); add('no failed queries', !bad.length, bad.map((q) => q.error.slice(0, 80)).join(' | ')); }
  for (const t of kase.uses_tables || []) add(`uses ${t}`, sqls.some((s) => wordRe(t).test(s)), 'table never queried');
  // Avoided = never read as a table (after FROM or JOIN, with or without a database prefix). A plain word
  // match would also catch a column of the same name, such as Donor in orgwise_budget.
  for (const t of kase.avoids_tables || []) add(`avoids ${t}`, !sqls.some((s) => tableRe(t).test(s)), 'table was queried');
  for (const p of kase.includes || []) add(`says /${p}/`, new RegExp(p, 'i').test(answer), 'not found');
  for (const p of kase.excludes || []) add(`never /${p}/`, !new RegExp(p, 'i').test(answer), 'found');
  for (const n of kase.numbers || []) {
    const { value, tolerance = 0 } = typeof n === 'object' ? n : { value: n };
    add(`number ${value}`, containsNumber(answer, value, tolerance), 'not found');
  }

  if (kase.expect && referenceRows) {
    const expected = expectedFrom(referenceRows, kase.expect);
    const { total, misses } = checkRows(answer, expected, kase.expect);
    if (!total) add('reference values', false, 'reference query returned no numbers');
    else add('reference values', misses.length === 0, misses.length ? `${total - misses.length}/${total} found; missing ${misses.slice(0, 6).join('; ')}${misses.length > 6 ? ' …' : ''}` : `${total}/${total} found`);
  }
  const passed = checks.filter((c) => c.ok).length;
  return { status: checks.every((c) => c.ok) ? 'pass' : 'fail', score: checks.length ? passed / checks.length : 0, checks };
}
