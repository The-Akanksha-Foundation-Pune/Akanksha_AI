import { getPool, defaultDatabase } from './db.js';

const cache = new Map(); // database -> { tables, text, loadedAt }

export async function loadSchema(database = defaultDatabase(), force = false) {
  if (cache.has(database) && !force) return cache.get(database);
  const pool = getPool(database);
  const [tableRows] = await pool.query(
    `SELECT TABLE_NAME AS name, TABLE_ROWS AS \`rows\`, TABLE_TYPE AS type
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_TYPE IN ('BASE TABLE', 'VIEW')
      ORDER BY TABLE_NAME`,
    [database],
  );
  const [colRows] = await pool.query(
    `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS name, COLUMN_TYPE AS type, COLUMN_KEY AS \`key\`, COLLATION_NAME AS coll, IS_NULLABLE AS nullable
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ?
      ORDER BY TABLE_NAME, ORDINAL_POSITION`,
    [database],
  );
  const byTable = new Map(
    tableRows.map((t) => [t.name, { name: t.name, type: t.type === 'VIEW' ? 'view' : 'table', rows: t.type === 'VIEW' ? null : Number(t.rows ?? 0), columns: [], indexes: [], collation: null }]),
  );
  // nullable: read by the printed pay-table check (sql module, payColumnInfo); not shown in the prompt.
  for (const c of colRows) byTable.get(c.tbl)?.columns.push({ name: c.name, type: c.type, key: c.key, nullable: c.nullable === 'YES' });
  // Collation of the table's text columns (the first one found; on 9 Dec 2026 no table mixed two). Joining text
  // columns of two tables with different collations fails, which was the second most common query error.
  for (const c of colRows) { const t = byTable.get(c.tbl); if (t && c.coll && !t.collation) t.collation = c.coll; }
  // Secondary indexes (column lists in index order); optional, the schema still loads without them.
  try {
    const [idxRows] = await pool.query(
      `SELECT TABLE_NAME AS tbl, INDEX_NAME AS idx, COLUMN_NAME AS col
         FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = ? AND INDEX_NAME <> 'PRIMARY'
        ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
      [database],
    );
    const byIndex = new Map();
    for (const r of idxRows) {
      const k = `${r.tbl}\u0000${r.idx}`;
      if (!byIndex.has(k)) byIndex.set(k, { tbl: r.tbl, cols: [] });
      byIndex.get(k).cols.push(r.col);
    }
    for (const { tbl, cols } of byIndex.values()) byTable.get(tbl)?.indexes.push(cols);
  } catch (err) {
    console.warn('index list unavailable:', err.message);
  }
  const tables = [...byTable.values()];
  const text = tables
    .map((t) => `${t.name} (${t.type === 'view' ? 'view' : `~${t.rows} rows`}): ` + t.columns.map((c) => `${c.name} ${c.type}${c.key === 'PRI' ? ' PK' : ''}`).join(', '))
    .join('\n');
  const entry = { database, tables, text, loadedAt: new Date().toISOString() };
  cache.set(database, entry);
  return entry;
}

export function clearSchemaCache() { cache.clear(); }

const FORBIDDEN = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|GRANT|REVOKE|LOCK|CALL|LOAD|SET|RENAME|HANDLER|USE)\b/i;

// ---- Bank account numbers in the Budget records (11 Dec 2026) ----
// Budget's account names (Account_Grouped and GL in expense_new, the names in gl_account_codes) carry Akanksha's
// bank account and fixed-deposit numbers, and the column cannot be closed: spending is defined by filtering on
// Account_Grouped. Until now only a line in RULES.md kept them out of answers. Every result from Budget is masked
// here, which run_sql, the clarify choices and the coverage check all go through: in a text value with a letter in
// it, each run of 9 to 18 digits becomes "xxxx" and its last 4 digits. Text without letters (a voucher number, a
// ledger code) is left alone unless it holds a number from the list below. Queries still filter on the stored
// value; only what comes back is masked.
// Also masked, the same day after review: digits alone in a text column whose name has "account" in it
// (maskBudgetRows). gl_account_codes.account_number is a six-digit ledger code, except on four inactive bank and
// card ledgers, where it holds a 9- to 15-digit number with no letters around it. The driver says which columns are
// text (a character set other than binary, 63) and their own name even under an alias, so amounts and the
// six-digit codes stay as they are.
// Also masked, after the second review the same day: the numbers themselves wherever they turn up. A query that cut
// the number out of the name (SUBSTRING_INDEX(Account_Grouped, ' : ', -1), which the model wrote three times on
// 10 Dec 2026), turned it into a number (CAST ... AS UNSIGNED), or put it in an error message got it back whole,
// and the 7- and 8-digit deposit numbers (105 active ledgers in gl_account_codes) were never masked at all. So the
// numbers are read from the account-name columns (budgetAccountNumbers, kept an hour) and every whole run of digits
// equal to one of them is masked in any text, number, JSON value or error message, and so is a number grouped by
// FORMAT() in any locale (maskChain) or with zeros after the point (a DECIMAL: CAST(... AS DECIMAL(20,2)) and AVG()
// returned every number whole until the second re-check of 11 Dec 2026). Amounts are left alone: Budget's are
// DOUBLE, and only a whole figure can equal an account number (none did on 11 Dec 2026). A listed number joined to
// other digits with nothing between them (REGEXP_REPLACE(name, '[^0-9]', '') runs the ledger codes and the account
// number together) is masked inside a longer run of digits (maskJoined; fourth re-check, 14 Dec 2026): one of 9 or
// more digits inside any longer run, one of 7 or 8 only inside a run of 13 or more, longer than any Budget amount (a
// 10-digit amount would hold some 7-digit number by chance). If the list cannot be read, every run of 9 or more digits in text is masked, letters or
// not, and every whole number of 9 to 18 digits; a number grouped by FORMAT() then comes back whole. This is a
// backstop for the ways a question is ordinarily answered, not a lock: a query built to get round it (digits spread
// apart, reversed, or split in pieces) is not caught. RULES.md says never to
// show these numbers; this is what holds when that rule is missed.
const MASKED_DATABASES = new Set(['budget']);
const LONG_DIGITS = /(?<!\d)\d{9,18}(?!\d)/g;
const ANY_LONG_DIGITS = /(?<!\d)\d{9,}(?!\d)/g; // with no list: a joined run of 19 or more digits too
const KNOWN_RUN = /(?<!\d)\d{7,18}(?!\d)/g;
const HAS_LETTER = /\p{L}/u;
// The e of a number written with an exponent is not a letter beside it: CAST(SUM(Amount) AS CHAR) of a total that
// should be 0 gives 1.4551915228366852e-11, and 27 such totals had their 16 digits hidden (fourth re-check, 14 Dec 2026).
const EXPONENT = /(?<=\d)e[+-]?\d+(?!\d)/gi;
const hasLetter = (s) => HAS_LETTER.test(s.replace(EXPONENT, ''));
const BINARY_CHARSET = 63;
const JSON_TYPE = 245;
const ACCOUNT_NAME = /account/i;
const hide = (d) => 'xxxx' + d.slice(-4);
const maskDigits = (s) => s.replace(LONG_DIGITS, hide);
// A known number counts with or without its leading zeros: CAST(... AS UNSIGNED) and "+ 0" drop them. 26 of the 299
// numbers read on 11 Dec 2026 start with a zero, and 5 of 40 cast that way came back whole before this.
const bare = (d) => d.replace(/^0+/, '');
const zeroFree = new WeakMap(); // per list: its numbers without leading zeros, as text and as JS numbers
function zeroFreeForms(known) {
  let forms = zeroFree.get(known);
  if (!forms) {
    forms = { text: new Set(), number: new Map(), joined: new Set() };
    for (const k of known) {
      const b = bare(k);
      if (b.length >= 7) forms.text.add(b); // text is searched for runs of 7 or more digits only
      // maskJoined looks for each number as stored and without its leading zeros: a 7-digit 0xxxxxx is 6 digits
      // without its zero, so it was never looked for inside a longer run (fifth re-check, 14 Dec 2026; one in Budget).
      for (const f of [k, b]) if (f.length >= 7) forms.joined.add(f);
      if (b.length >= 5) forms.number.set(Number(b), k); // past 2^53 this rounds as MySQL's number does; shown with the stored digits
    }
    zeroFree.set(known, forms);
  }
  return forms;
}
const isKnown = (d, known) => known.has(d) || zeroFreeForms(known).text.has(bare(d));
// The stored number a run of digits stands for: itself, or the same without its leading zeros (a deposit number
// stored as 0123456 is 123456 once cast). Null when it is not on the list.
const storedFor = (d, known) => (isKnown(d, known) ? d : zeroFreeForms(known).number.get(Number(d)) || null);
// Digits grouped as FORMAT() writes a number, in any of MySQL's locales: 12,345,678 and 1,23,45,678 (en_IN),
// 12.345.678 (de_DE and 27 more), 12'345'678 (de_CH, it_CH, rm_CH), 12 345 678 (cs_CZ, fi_FI and 8 more), and a NUL
// between the groups (bg_BG); the no-break spaces are there for numbers formatted elsewhere. A run of digit groups
// joined by these is cut into windows of consecutive groups joined by one and the same separator: the first group of 1
// to 3 digits, then all of 3 (Western) or of 2 ending in one of 3 (Indian), 5 to 18 digits in all. From each group on,
// the longest window that stands for a stored number is masked, with an all-zero decimal part after it
// (12,345,678.00). Third re-check, 11 Dec 2026: a comma or full stop beside the number ended the match, so a
// GROUP_CONCAT list ("87,654,321, 12,34,567"), "Rs." or "No." just before it, and every locale grouping with full
// stops, apostrophes or spaces came back whole.
const DIGIT_CHAIN = /(?<!\d)\d+(?:[,.' \u0000\u00a0\u202f]\d+)+/g;
const isGrouping = (g) => g[0].length <= 3 && g.at(-1).length === 3
  && (g.slice(1).every((x) => x.length === 3) || g.slice(1, -1).every((x) => x.length === 2));
function maskChain(chain, known) {
  const groups = chain.split(/\D/);
  const seps = chain.match(/\D/g); // seps[i] joins groups[i] and groups[i + 1]
  let out = '';
  for (let i = 0; i < groups.length; i++) {
    let last = i, stored = null;
    for (let j = i + 1, d = groups[i]; j < groups.length && seps[j - 1] === seps[i]; j++) {
      d += groups[j];
      if (d.length > 18) break;
      if (d.length >= 5 && isGrouping(groups.slice(i, j + 1))) { const k = storedFor(d, known); if (k) { last = j; stored = k; } }
    }
    if (stored) {
      const point = seps[last];
      if (last + 1 < groups.length && point !== seps[i] && (point === '.' || point === ',') && /^0+$/.test(groups[last + 1])) last++;
      out += hide(stored);
    } else out += groups[i];
    if (last < seps.length) out += seps[last];
    i = last;
  }
  return out;
}
// Each listed number, as stored and without its leading zeros, inside a longer run of digits (the run itself is not a
// listed number: KNOWN_RUN went first): one of 9 or more digits in any run, one of 7 or 8 in a run of 13 or more. Overlapping or adjacent ones are masked as one.
// A run past 200 digits is masked whole.
const JOINED_RUN = /\d{10,}/g;
function maskJoined(run, known) {
  if (run.length > 200) return hide(run);
  const hit = new Uint8Array(run.length);
  let any = false;
  for (const k of zeroFreeForms(known).joined) {
    if (k.length < 9 && run.length < 13) continue;
    for (let at = run.indexOf(k); at >= 0; at = run.indexOf(k, at + 1)) { hit.fill(1, at, at + k.length); any = true; }
  }
  if (!any) return run;
  let out = '';
  for (let i = 0; i < run.length;) {
    let j = i;
    while (j < run.length && hit[j] === hit[i]) j++;
    out += hit[i] ? hide(run.slice(i, j)) : run.slice(i, j);
    i = j;
  }
  return out;
}
const maskKnown = (s, known) => s
  .replace(KNOWN_RUN, (d) => (isKnown(d, known) ? hide(d) : d))
  .replace(JOINED_RUN, (r) => maskJoined(r, known))
  .replace(DIGIT_CHAIN, (c) => maskChain(c, known));
const usable = (known) => (known && known.size ? known : null);

// Text from a Budget result: the known numbers, then (as before) every long run in text with a letter in it or in a
// column named for an account. With no list of known numbers, every long run.
function maskText(s, known, account = false) {
  const list = usable(known);
  // A cell that is only the number without its leading zeros (CAST(CAST(... AS UNSIGNED) AS CHAR)), zero decimals
  // or not: shorter than the runs searched for below.
  const short = list && /^-?(\d{5,6})(?:[.,]0+)?$/.exec(s);
  if (short) { const k = zeroFreeForms(list).number.get(Number(short[1])); if (k) return hide(k); }
  // The letter rule first: it hides a whole run of 9 to 18 digits, where maskJoined would leave the digits round a
  // listed number inside it.
  const first = account || hasLetter(s) ? maskDigits(s) : s;
  return list ? maskKnown(first, list) : first.replace(ANY_LONG_DIGITS, hide);
}
// A whole number that is one of the account numbers (or, with no list, any whole number of 9 to 18 digits). A
// number sent as text (a DECIMAL, a big integer) counts by its whole part when its decimals are all zero:
// mysql2 gives CAST(... AS DECIMAL(20,2)) as "12345678901234.00".
function maskNumber(v, known) {
  const list = usable(known);
  if (list && typeof v === 'number' && Number.isInteger(v)) {
    const stored = zeroFreeForms(list).number.get(Math.abs(v));
    if (stored) return hide(stored);
  }
  const m = /^-?(\d{5,18})(?:\.0*)?$/.exec(String(v));
  if (!m) return v;
  if (!list) return m[1].length >= 9 ? hide(m[1]) : v;
  const stored = storedFor(m[1], list);
  return stored ? hide(stored) : v;
}
// Any value: text, a number, or parsed JSON (JSON_ARRAYAGG, JSON_OBJECTAGG: keys too). Dates stay; a binary value
// (CAST(... AS BINARY)) stays unless its text holds a number to mask, and then it comes back as that text, masked.
function maskDeep(v, known) {
  if (typeof v === 'string') return maskText(v, known);
  if (typeof v === 'number' || typeof v === 'bigint') return maskNumber(v, known);
  if (Array.isArray(v)) return v.map((x) => maskDeep(x, known));
  if (Buffer.isBuffer(v)) { const t = v.toString('latin1'); const m = maskText(t, known); return m === t ? v : m; }
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [maskText(k, known), maskDeep(x, known)]));
  }
  return v;
}

// The account and deposit numbers, read from the columns that hold them: every run of 7 to 18 digits in them. On
// 11 Dec 2026 these were the only text columns of Budget with runs of 7 or more digits, apart from voucher numbers
// (expense_new.Voucher_Document_Number, left alone unless they hold letters, as before). Kept an hour; when reading
// fails, the last list (or none) is used and reading is tried again after a minute. A new read is added to the last
// list, never put in its place: one table that fails or is empty while it is reloaded would otherwise shrink the
// list for an hour (re-check, 11 Dec 2026). A read in which a table failed is tried again after a minute, not an
// hour, and the failure goes to the log.
const ACCOUNT_SOURCES = [['expense_new', 'Account_Grouped'], ['expense_new', 'GL'],
  ['gl_account_codes', 'name'], ['gl_account_codes', 'display_name'], ['gl_account_codes', 'account_number']];
const NUMBERS_TTL_MS = 60 * 60 * 1000;
const NUMBERS_RETRY_MS = 60 * 1000;
let accountNumbers = { set: null, at: 0, failedAt: 0, loading: null };
async function readAccountNumbers(database) {
  const set = new Set();
  let failed = 0;
  const conn = await getPool(database).getConnection();
  try {
    await conn.query('SET SESSION MAX_EXECUTION_TIME = 20000');
    await conn.query('SET SESSION TRANSACTION READ ONLY');
    for (const [table, column] of ACCOUNT_SOURCES) {
      try {
        const [rows] = await conn.query(`SELECT DISTINCT \`${column}\` AS v FROM \`${table}\` WHERE \`${column}\` REGEXP '[0-9]{7}'`);
        for (const r of rows) for (const m of String(r.v ?? '').matchAll(KNOWN_RUN)) set.add(m[0]);
      } catch (err) { // a table or column that is gone, or a timeout: the others still count
        failed++;
        console.warn(`budget account numbers: could not read ${table}.${column}:`, err.message);
      }
    }
  } finally {
    conn.release();
  }
  return { set, failed };
}
export async function budgetAccountNumbers(database) {
  const now = Date.now();
  const fresh = accountNumbers.set && now - accountNumbers.at < NUMBERS_TTL_MS;
  if (!fresh && !accountNumbers.loading && now - accountNumbers.failedAt >= NUMBERS_RETRY_MS) {
    accountNumbers.loading = readAccountNumbers(database)
      .then(({ set, failed }) => {
        // a partial read counts as fresh for a minute only, so the table that failed is read again soon
        const at = failed ? Date.now() - NUMBERS_TTL_MS + NUMBERS_RETRY_MS : Date.now();
        if (set.size) accountNumbers = { set: accountNumbers.set ? new Set([...accountNumbers.set, ...set]) : set, at, failedAt: 0, loading: null };
        else accountNumbers = { ...accountNumbers, failedAt: Date.now(), loading: null };
      })
      .catch(() => { accountNumbers = { ...accountNumbers, failedAt: Date.now(), loading: null }; });
  }
  // Only the first read is waited for; after that the last list is used while a new one is read.
  if (!accountNumbers.set && accountNumbers.loading) await accountNumbers.loading;
  return accountNumbers.set;
}

// Rows of a Budget result, masked as above. fields (mysql2's column details) say which columns are text (a character
// set other than binary, 63), which are JSON and what a column was called before an alias; known is the list from
// budgetAccountNumbers (null: none could be read). Pure.
export function maskBudgetRows(rows, fields = [], known = null) {
  const byName = new Map((fields || []).map((f) => [f.name, f]));
  const cell = (k, v) => {
    if (v == null) return v;
    const f = byName.get(k);
    if (!f) return maskDeep(v, known);
    if (f.characterSet !== BINARY_CHARSET) {
      return typeof v === 'string' ? maskText(v, known, ACCOUNT_NAME.test(`${f.orgName || ''} ${f.name || ''}`)) : maskDeep(v, known);
    }
    // Binary character set: numbers (DECIMAL included, which mysql2 gives as text: CAST(... AS DECIMAL(20,0)) and
    // (20,2) returned the numbers whole until the re-checks of 11 Dec 2026, while Budget's amounts are DOUBLE),
    // dates, and JSON from a result MySQL builds first (DISTINCT, a CTE or derived table with GROUP BY), which the
    // driver still parses into an object.
    if (f.columnType === JSON_TYPE || (v && typeof v === 'object')) return maskDeep(v, known);
    return typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' ? maskNumber(v, known) : v;
  };
  return rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return maskDeep(row, known);
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [maskText(k, known), cell(k, v)]));
  });
}

export async function runReadOnlySql(database, sql, { maxRows = 200, timeoutMs = 20000 } = {}) {
  const cleaned = String(sql).trim().replace(/;+\s*$/, '');
  if (cleaned.includes(';')) throw new Error('Only a single statement is allowed');
  if (!/^\s*(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(cleaned)) throw new Error('Only read-only SELECT/SHOW/DESCRIBE queries are allowed');
  if (FORBIDDEN.test(cleaned)) throw new Error('Query contains a forbidden keyword');

  const masked = MASKED_DATABASES.has(String(database).toLowerCase());
  const known = masked ? await budgetAccountNumbers(database) : null; // read before taking a connection for the query
  const conn = await getPool(database).getConnection();
  try {
    await conn.query(`SET SESSION MAX_EXECUTION_TIME = ${Math.floor(timeoutMs)}`);
    await conn.query('SET SESSION TRANSACTION READ ONLY');
    let rows, fields;
    try {
      [rows, fields] = await conn.query(cleaned);
    } catch (err) {
      if (!masked) throw err;
      // MySQL quotes values in some errors ("Truncated incorrect INTEGER value: '...'")
      const e = new Error(maskText(String(err.message), known));
      e.code = err.code; e.errno = err.errno;
      throw e;
    }
    const list = Array.isArray(rows) ? rows : [];
    // Only the rows handed on are masked (rowCount still counts them all).
    let kept = list.slice(0, Math.max(maxRows, 5000));
    if (masked) kept = maskBudgetRows(kept, fields, known);
    return { rows: kept.slice(0, maxRows), rowCount: list.length, truncated: list.length > maxRows, allRows: list.length > maxRows ? kept.slice(0, 5000) : null };
  } finally {
    conn.release();
  }
}

// Compact rendering of a result for the model: CSV with trimmed cells, plus summary lines when rows were cut.
const CELL_MAX = 120;
const csvCell = (v) => {
  if (v == null) return '';
  let t = v instanceof Date ? v.toISOString().slice(0, 19).replace('T', ' ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (t.length > CELL_MAX) t = t.slice(0, CELL_MAX - 1) + '…';
  return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};

export function renderResult(result, allRows) {
  const rows = result.rows;
  if (!rows.length) return 'No rows.';
  const cols = Object.keys(rows[0]);
  const lines = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))];
  if (result.truncated && Array.isArray(allRows)) {
    const stats = cols.map((c) => {
      const nums = allRows.map((r) => (typeof r[c] === 'number' ? r[c] : Number(r[c]))).filter((n) => Number.isFinite(n));
      if (nums.length !== allRows.length || !nums.length) return null;
      const sum = nums.reduce((a, b) => a + b, 0);
      return `${c}: min ${Math.min(...nums)}, max ${Math.max(...nums)}, sum ${Number.isInteger(sum) ? sum : sum.toFixed(2)}`;
    }).filter(Boolean);
    lines.push('', `[${rows.length} of ${result.rowCount} rows shown. Totals over all ${result.rowCount} rows${stats.length ? ': ' + stats.join('; ') : ''}. Use GROUP BY or a tighter WHERE if you need the rest.]`);
  }
  return lines.join('\n');
}

// A query result as a Markdown table, printed to the user as-is (the model never retypes it).
const mdCell = (v) => {
  if (v == null) return '';
  let t = v instanceof Date ? v.toISOString().slice(0, 19).replace('T', ' ').replace(/ 00:00:00$/, '') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (t.length > CELL_MAX) t = t.slice(0, CELL_MAX - 1) + '…';
  return t.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
};

export function renderMarkdownTable(rows, { title = '', total = rows.length } = {}) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const numeric = cols.map((c) => rows.every((r) => r[c] == null || typeof r[c] === 'number' || (typeof r[c] === 'string' && r[c].trim() !== '' && Number.isFinite(Number(r[c])))));
  const lines = [
    '| ' + cols.map(mdCell).join(' | ') + ' |',
    '| ' + cols.map((_, i) => (numeric[i] ? '---:' : '---')).join(' | ') + ' |',
    ...rows.map((r) => '| ' + cols.map((c) => mdCell(r[c])).join(' | ') + ' |'),
  ];
  const head = title ? `**${String(title).replace(/\s+/g, ' ').trim().slice(0, 120)}**\n\n` : '';
  const foot = total > rows.length ? `\n\n_Showing the first ${rows.length} of ${total} rows. Narrow the question to see the rest._` : '';
  return head + lines.join('\n') + foot;
}
