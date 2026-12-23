// The free checks of the nightly review: plain code, no model call. Each returns issues as {kind, detail}.
// Kept apart from index.js so they can be tested without a database (checks.test.mjs).
import { checkNumbers } from '../../numberCheck.js';

// Known mistakes, each tied to a rule in server/prompts/RULES.md: the query shows the rule was not followed.
// Add one here when a rule is added for a mistake that can be seen in the SQL itself.
export const RULE_CHECKS = [
  {
    kind: 'rule_raz_comprehension',
    test: ({ sql }) => razAveragesZeros(sql),
    detail: 'Averaged RAZ comprehension_score over every child, including the placeholder 0 for children not assessed (level AA / Not AA). RULES.md: average only rows with comprehension IS NOT NULL.',
  },
  {
    kind: 'rule_staff_table',
    test: ({ sql }) => /\b(FROM|JOIN)\s+(`?AFDW`?\.)?`?employees`?(\s|$|,|\))/i.test(sql),
    detail: 'Read AFDW.employees for a staff question. RULES.md: staff questions use AFDW.historical_employees only (employees has no exit dates).',
  },
  {
    kind: 'rule_text_dates',
    test: ({ sql }) => /\b(MIN|MAX)\s*\(\s*[\w.`]*(relieving_date|joining_date|date_of_joining)\s*\)/i.test(sql) && !/STR_TO_DATE/i.test(sql),
    detail: 'MIN/MAX on a staff date stored as text (for example 05-Nov-2026) without STR_TO_DATE: the result is alphabetical, not the earliest or latest date.',
  },
  {
    kind: 'rule_budget_table',
    test: ({ sql, database }) => database === 'Budget' && /\b(FROM|JOIN)\s+(`?Budget`?\.)?`?donor`?(\s|$|,|\))/i.test(sql),
    detail: 'Read the donor table. RULES.md: budget figures come from orgwise_budget (donor holds every FY 2027 line twice since 10 Dec 2026).',
  },
  {
    kind: 'rule_budget_type_filter',
    test: ({ sql, database }) => database === 'Budget' && budgetTypeDropsYear(sql),
    detail: "Left the grand-total row of expense_new out with a filter on Type (Type <> 'Overall Total' or the like). Type is blank on every row from April 2026, so that filter drops all of FY 2026-27. RULES.md: that row has no date, account group, GL, donor or cost centre, so a filter on any of those leaves it out.",
  },
  {
    kind: 'rule_visits_helpdesk',
    test: ({ question, database }) => database === 'IT_helpdesk' && /\bvisit/i.test(question || ''),
    detail: 'A question about visits was answered with queries on IT_helpdesk (tickets). RULES.md: visits are in tether_forms.it_visit_submissions; from another database, run no query and ask for a new chat.',
  },
  {
    kind: 'rule_consultant_copy',
    test: ({ sql, database }) => database === 'AFDW' && /\bconsultant_\w+/i.test(sql),
    detail: 'Read the old consultant_* copies in AFDW. RULES.md: consultant questions are answered from consultant_mgmt.',
  },
];

// ---------------------------------------------------------------------------------------------------------
// The grand-total row of Budget's expense_new left out with a filter on Type (rule_budget_type_filter, 11 Dec 2026).
// Type is recorded up to March 2026 only, so Type <> 'Overall Total' is NULL, not true, for every row from April
// 2026: 14 of 217 Budget queries wrote it on 10 Dec 2026, and 8 of them returned nothing. A form that keeps the
// blank rows (Type IS NULL OR ..., COALESCE or IFNULL around Type, the NULL-safe <=>) is not flagged. Comments are
// dropped, quoted text is kept: the test is on the words 'Overall Total'.
// Each filter is judged on its own (re-check, 11 Dec 2026): a NULL-safe join, a COALESCE(Type, ...) in the select
// list or a Type IS NULL in another part of a UNION anywhere in the query used to excuse a plain filter elsewhere
// (sql_runs 2245). COALESCE, IFNULL and <=> never match TYPE_DROPS; only Type IS NULL (or ISNULL(Type)) joined by
// OR to the filter itself keeps the blank rows, so that pair is taken out before the test: with OR or ||, brackets
// round either side, and other tests on Type between them (Type IS NULL OR Type = '' OR Type <> 'Overall Total').
// Brackets count only in pairs, up to two deep, and the spaces round OR can be read one way only (third re-check,
// 11 Dec 2026: with brackets taken one by one and spaces read either side of OR, a filter laid out over eight
// indented lines took 17 s to test, nine lines 35 s, inside the server).
const TYPE_DROPS = /\bType`?\s*(?:<>|!=)\s*'Overall Total'|\bNOT\s*\(\s*(?:`?\w+`?\s*\.\s*)?`?Type`?\s*=\s*'Overall Total'\s*\)|\bType`?\s+NOT\s+(?:IN\s*\([^)]*'Overall Total'|LIKE\s+'Overall)/i;
const TYPE_COL = '(?:`?\\w+`?\\s*\\.\\s*)?`?\\bType`?';
const TYPE_TEST = `(?:${TYPE_COL}\\s*(?:(?:<>|!=)\\s*'Overall Total'|NOT\\s+IN\\s*\\([^)]*'Overall Total'[^)]*\\)|NOT\\s+LIKE\\s+'Overall[^']*')|\\bNOT\\s*\\(\\s*${TYPE_COL}\\s*=\\s*'Overall Total'\\s*\\))`;
const TYPE_NULL = `(?:${TYPE_COL}\\s+IS\\s+NULL\\b|\\bISNULL\\s*\\(\\s*${TYPE_COL}\\s*\\))`;
const TYPE_OTHER = `${TYPE_COL}\\s*(?:=|<>|!=)\\s*'[^']*'`; // Type = '' beside the two
const OR_ = '\\s*(?:\\bOR\\b|\\|\\|)\\s*';
const wrapped = (x) => `(?:${x}|\\(\\s*(?:${x})\\s*\\)|\\(\\s*\\(\\s*(?:${x})\\s*\\)\\s*\\))`;
const TYPE_BLANK_KEPT = new RegExp(`${wrapped(TYPE_NULL)}(?:${OR_}${wrapped(TYPE_OTHER)})*?${OR_}${wrapped(TYPE_TEST)}|${wrapped(TYPE_TEST)}(?:${OR_}${wrapped(TYPE_OTHER)})*?${OR_}${wrapped(TYPE_NULL)}`, 'gi');
const withoutComments = (sql) => String(sql || '').replace(
  /'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`|\/\*[\s\S]*?\*\/|--(?=\s|$)[^\n]*|#[^\n]*/g,
  (m) => (/^['"`]/.test(m) ? m : ' '));
function budgetTypeDropsYear(sql) {
  const text = withoutComments(sql);
  return /\bexpense_new\b/i.test(text) && TYPE_DROPS.test(text.replace(TYPE_BLANK_KEPT, ' '));
}

// ---------------------------------------------------------------------------------------------------------
// RAZ comprehension averaged with the placeholder zeros (rule_raz_comprehension).
// Until 11 Dec 2026 the words "comprehension IS NOT NULL" anywhere in the query, even in a comment, passed it. That
// missed the "halfway" mistake RULES.md warns about: counting the assessed children with
// SUM/COUNT(CASE WHEN comprehension IS NOT NULL ...) or in HAVING, and still averaging every child with a plain
// AVG(comprehension_score). Now the filter counts only where it applies to the average: inside the AVG(...), in the
// WHERE (or a JOIN's ON) of the SELECT that averages, or in the subqueries or WITH tables that SELECT reads its rows
// from (assessedOnly says exactly which). Every AVG whose argument names comprehension_score is looked at, so
// AVG(CASE WHEN attendance = 'P' THEN comprehension_score END) counts too: it leaves out the absent children but not
// the placeholder zeros. Inside the AVG, what counts is the value the argument takes on a row whose comprehension is
// NULL, read the way MySQL evaluates it there (nullOn): which WHEN or IF() branch such a row can reach, and whether
// every one it can reach gives NULL. So CASE WHEN comprehension IS NOT NULL THEN comprehension_score END passes, and
// the same with ELSE 0, IF(comprehension IS NOT NULL, comprehension_score, 0), a COALESCE(..., 0) round it or the IF
// the wrong way round does not (fourth re-check, 14 Dec 2026: until then a not-null test anywhere in the AVG passed,
// and each of those gives the unassessed children a 0 again). Earlier: a test that gives NULL counts only when it is
// the null test alone or joined to others by OR: with AND ((comprehension IS NULL OR attendance = 'A') AND grade = 'KG'
// THEN NULL) the zeros outside KG stay (re-check, 11 Dec 2026); a test is read as words and brackets, not with one
// pattern (third re-check, 11 Dec 2026: the pattern let NOT IN, NOT LIKE and IS NULL IS FALSE through, and an IF()
// with many commas took cubic time). The score also
// counts under a name the query gives it (comprehension_score AS cs, then AVG(cs)): 7 of the 51 real queries on
// raz_assessment_data by then renamed it.
// A hit is a hint for the reviewing model (it decides alone unless its call fails), so a rare odd form that is right
// but flagged costs less than a miss.

const SCORE = /\bcomprehension_score\b/i;
const NOT_NULL = /\bcomprehension\s+IS\s+NOT\s+NULL\b|\bNOT\s+ISNULL\s*\(\s*(?:\w+\s*\.\s*){0,2}comprehension\s*\)/i;
const COL = '(?:\\w+\\s*\\.\\s*){0,2}comprehension'; // the column, with up to two prefixes (db.table.comprehension)
const COLUMN = new RegExp(`^${COL}$`, 'i');
const NULL_TEST = new RegExp(`^(?:${COL}\\s+IS\\s+NULL|ISNULL\\s*\\(\\s*${COL}\\s*\\)|${COL}\\s*<=>\\s*NULL|NULL\\s*<=>\\s*${COL})$`, 'i');
const NOT_NULL_TEST = new RegExp(`^${COL}\\s+IS\\s+NOT\\s+NULL$`, 'i');
// comprehension compared with something (=, <, IN, LIKE, BETWEEN, NOT IN ...), which is NULL when comprehension is
// (not <=>, which is 0 or 1).
const NULL_COMPARE = new RegExp(`^${COL}\\s*(?:(?!<=>)[=<>!]|\\b(?:NOT|IN|LIKE|REGEXP|RLIKE|BETWEEN|SOUNDS|MEMBER)\\b)`, 'i');
// Functions that give NULL when one of their arguments is NULL.
const PASS_NULL = new Set(['ROUND', 'TRUNCATE', 'ABS', 'CEIL', 'CEILING', 'FLOOR', 'GREATEST', 'LEAST', 'SIGN', 'POW', 'POWER',
  'SQRT', 'EXP', 'LN', 'LOG', 'LOG2', 'LOG10', 'MOD']);
// Where each bracket of `text` closes (-1 if never).
function closers(text) {
  const close = new Array(text.length).fill(-1), open = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') open.push(i);
    else if (text[i] === ')' && open.length) close[open.pop()] = i;
  }
  return close;
}
// `text` split at the separators found at its own level: not inside brackets, nor inside a CASE ... END.
function splitTop(text, sep) {
  const parts = [];
  let depth = 0, from = 0;
  for (const m of text.matchAll(new RegExp(`[()]|\\b(?:CASE|END)\\b|${sep}`, 'gi'))) {
    const w = m[0].toUpperCase();
    if (w === '(' || w === 'CASE') depth++;
    else if (w === ')' || w === 'END') depth = Math.max(0, depth - 1);
    else if (!depth) { parts.push(text.slice(from, m.index)); from = m.index + m[0].length; }
  }
  return [...parts, text.slice(from)];
}
// `text` without the spaces and the brackets round all of it.
function unwrap(text) {
  let t = text.trim();
  while (t[0] === '(' && closers(t)[0] === t.length - 1) t = t.slice(1, -1).trim();
  return t;
}
// Whether a WHEN or IF() test is met on a row whose comprehension is NULL: 'yes' on every such row, 'no' on none, or
// 'maybe'. Read as MySQL reads it: OR, then XOR (not followed: 'maybe'), then AND (a BETWEEN takes the AND after it),
// then NOT, then one test.
function taken(cond, depth = 0) {
  const c = unwrap(cond);
  if (NULL_TEST.test(c)) return 'yes';
  if (NOT_NULL_TEST.test(c)) return 'no';
  if (depth >= 50) return 'maybe';
  const ors = splitTop(c, '\\bOR\\b|\\|\\|');
  if (ors.length > 1) {
    const v = ors.map((p) => taken(p, depth + 1));
    return v.includes('yes') ? 'yes' : v.every((x) => x === 'no') ? 'no' : 'maybe';
  }
  if (splitTop(c, '\\bXOR\\b').length > 1) return 'maybe';
  const ands = [];
  for (const p of splitTop(c, '\\bAND\\b|&&')) {
    const last = ands.at(-1);
    if (last && !last.closed && splitTop(last.text, '\\bBETWEEN\\b').length > 1) Object.assign(last, { text: `${last.text} AND ${p}`, closed: true });
    else ands.push({ text: p, closed: false });
  }
  if (ands.length > 1) {
    const v = ands.map((p) => taken(p.text, depth + 1));
    return v.includes('no') ? 'no' : v.every((x) => x === 'yes') ? 'yes' : 'maybe';
  }
  if (/^NOT\b/i.test(c)) return taken(c.slice(3), depth + 1) === 'yes' ? 'no' : 'maybe';
  if (NULL_COMPARE.test(c) && !/\bIS\b|<=>/i.test(c)) return 'no';
  return 'maybe';
}
// A CASE ... END that is all of `e`: its operand ('' for CASE WHEN ...), its [WHEN, THEN] pairs and its ELSE (null
// if none); null when `e` is not one.
function caseParts(e) {
  if (!/^CASE\b/i.test(e) || !/\bEND$/i.test(e)) return null;
  const marks = [];
  let depth = 0, level = 0;
  for (const m of e.matchAll(/[()]|\b(?:CASE|WHEN|THEN|ELSE|END)\b/gi)) {
    const w = m[0].toUpperCase();
    if (w === '(') depth++;
    else if (w === ')') depth = Math.max(0, depth - 1);
    else if (depth) continue;
    else if (w === 'CASE') level++;
    else if (w === 'END') {
      if (--level > 0) continue;
      if (m.index + 3 !== e.length) return null; // this CASE ends before the text does
      marks.push({ w, at: m.index, to: e.length });
    } else if (level === 1) marks.push({ w, at: m.index, to: m.index + w.length });
  }
  if (level !== 0 || marks.at(-1)?.w !== 'END') return null;
  const parts = { operand: e.slice(4, marks[0].at).trim(), branches: [], other: null };
  for (let i = 0; i < marks.length - 1; i++) {
    const body = e.slice(marks[i].to, marks[i + 1].at);
    if (marks[i].w === 'WHEN') parts.branches.push([body, null]);
    else if (marks[i].w === 'THEN' && parts.branches.length) parts.branches.at(-1)[1] = body;
    else if (marks[i].w === 'ELSE') parts.other = body;
  }
  return parts;
}
// Whether an expression is NULL on every row whose comprehension is NULL: NULL itself, the comprehension column, a
// CASE or IF() whose branches such a row can reach all give NULL, COALESCE / IFNULL of such values only, and
// arithmetic, a rounding or a cast of one. Anything else may not be.
function nullOn(expr, depth = 0) {
  if (depth > 50) return false;
  const e = unwrap(expr).replace(/^(?:DISTINCT|ALL)\s+/i, '');
  if (/^NULL$/i.test(e) || COLUMN.test(e)) return true;
  const kase = caseParts(e);
  if (kase) {
    const simple = kase.operand !== '';
    for (const [when, then] of kase.branches) {
      // a simple CASE on comprehension compares NULL with each value: no WHEN is met
      const t = !simple ? taken(when) : COLUMN.test(kase.operand) ? 'no' : 'maybe';
      if (t === 'no') continue;
      if (then == null || !nullOn(then, depth + 1)) return false;
      if (t === 'yes') return true;
    }
    return kase.other == null || nullOn(kase.other, depth + 1);
  }
  const call = /^(\w+)\s*\(/.exec(e);
  if (call && closers(e)[call[0].length - 1] === e.length - 1) {
    const name = call[1].toUpperCase(), args = splitTop(e.slice(call[0].length, -1), ',');
    if (name === 'IF') {
      if (args.length !== 3) return false;
      const t = taken(args[0]);
      return (t === 'no' || nullOn(args[1], depth + 1)) && (t === 'yes' || nullOn(args[2], depth + 1));
    }
    if (name === 'COALESCE' || name === 'IFNULL') return args.every((a) => nullOn(a, depth + 1));
    if (name === 'NULLIF') return nullOn(args[0], depth + 1);
    if (name === 'CAST' || name === 'CONVERT') return nullOn(splitTop(args[0], '\\bAS\\b|\\bUSING\\b')[0], depth + 1);
    return PASS_NULL.has(name) && args.some((a) => nullOn(a, depth + 1));
  }
  const terms = splitTop(e, '[-+*/%]|\\bDIV\\b|\\bMOD\\b');
  return terms.length > 1 && terms.some((x) => x.trim() !== '' && nullOn(x, depth + 1));
}
// Whether an AVG's argument leaves the rows without comprehension out.
const nullsLeftOut = (arg) => nullOn(arg);
// Words that can follow the column without being a name for it (comprehension_score FROM, ... END).
const NOT_A_NAME = new Set(['FROM', 'END', 'THEN', 'ELSE', 'WHEN', 'AND', 'OR', 'XOR', 'IS', 'AS', 'NOT', 'IN', 'DIV', 'MOD',
  'ASC', 'DESC', 'LIMIT', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'CROSS', 'ON',
  'USING', 'BETWEEN', 'LIKE', 'REGEXP', 'NULL', 'OVER', 'COLLATE', 'WINDOW']);
let score = SCORE; // comprehension_score and the names this query gives it (set by razAveragesZeros)
const CLAUSE_END = 'GROUP\\s+BY|HAVING|WINDOW|ORDER\\s+BY|LIMIT';

// The SQL without comments and quoted text, so neither can pass or fail the check; backticks dropped.
const bareSql = (sql) => String(sql || '').replace(
  /'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`|\/\*[\s\S]*?\*\/|--(?=\s|$)[^\n]*|#[^\n]*/g,
  (m) => (m[0] === '`' ? m.slice(1, -1) : m[0] === "'" || m[0] === '"' ? "''" : ' '));

// The query as nested brackets: text = what is inside, flat = the same with each bracket in it written (#n),
// parts = those brackets, nested the same way.
function nest(text) {
  const parts = [];
  let flat = '', depth = 0, from = 0;
  const close = (to) => { parts.push(nest(text.slice(from, to))); flat += `(#${parts.length - 1})`; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') { if (depth++ === 0) from = i + 1; }
    else if (c === ')' && depth) { if (--depth === 0) close(i); }
    else if (!depth) flat += c;
  }
  if (depth) close(text.length); // a bracket left open
  return { text, flat, parts };
}

const isSelect = (node) => /^\s*(?:SELECT|WITH)\b/i.test(node.flat);
const clause = (flat, word, end) => flat.match(new RegExp(`\\b${word}\\b([\\s\\S]*?)(?=\\b(?:${end})\\b|$)`, 'i'))?.[1] || '';
const unionParts = (flat) => flat.split(/\bUNION(?:\s+ALL|\s+DISTINCT)?\b/i);

// A SELECT's WITH tables (name -> bracket) and the rest of it (body).
function withList(node, ctes) {
  const head = node.flat.match(/^\s*WITH\s+(?:RECURSIVE\s+)?/i);
  if (!head) return { body: node.flat, ctes, defs: [] };
  const scope = new Map(ctes), defs = [];
  let rest = node.flat.slice(head[0].length), d;
  while ((d = rest.match(/^(\w+)\s*(?:\(#\d+\)\s*)?AS\s*\(#(\d+)\)\s*(,?)\s*/i))) {
    scope.set(d[1].toLowerCase(), node.parts[d[2]]);
    defs.push(node.parts[d[2]]);
    rest = rest.slice(d[0].length);
    if (!d[3]) break;
  }
  return { body: rest, ctes: scope, defs };
}

// A condition's words with its brackets put back, except subqueries: a filter inside IN (...) or EXISTS (...) is
// about other rows, not the rows being averaged.
const condText = (node, flat = node.flat) => flat.replace(/\(#(\d+)\)/g, (_, n) => (isSelect(node.parts[n]) ? '(#)' : `(${condText(node.parts[n])})`));
// Whether a subquery or WITH table can bring comprehension_score with it: it names the column, or selects * (or
// alias.* among other columns: SELECT s.city, r.*) over rows that hold it: raz_assessment_data inside it, or a WITH
// table that brings it. A * over city or attendance brings no score (re-check, 11 Dec 2026: such a WITH table
// beside a correctly filtered one was flagged). RAZ_TABLE also takes copies such as raz_assessment_data_backup_...,
// but not a WITH table the query names so (readsRaz). Each answer is worked out once per bracket and scope
// (remember): WITH tables that each read the two before them branched out, and 40 of them were never judged.
const STAR = /\bSELECT\s+(?:DISTINCT\s+)?(?:[^;]*,\s*)?(?:\w+\s*\.\s*)?\*/i;
const RAZ_TABLE = /\braz_assessment_data\w*/gi;
const readsRaz = (text, ctes) => [...text.matchAll(RAZ_TABLE)].some((m) => !ctes.has(m[0].toLowerCase()));
let steps = 0; // work done for one query; a query that would take too long to read is not judged (razAveragesZeros)
let scoreMemo = new Map(), assessedMemo = new Map(); // per query: bracket -> scope -> answer
// A WITH table that names itself is taken as `busy` while its own answer is worked out.
function remember(memo, node, ctes, busy, work) {
  let byScope = memo.get(node);
  if (!byScope) memo.set(node, (byScope = new Map()));
  if (byScope.has(ctes)) return byScope.get(ctes);
  byScope.set(ctes, busy);
  const answer = work();
  byScope.set(ctes, answer);
  return answer;
}
function bringsScore(source, ctes = new Map()) {
  return remember(scoreMemo, source, ctes, false, () => {
    if (++steps > 5000) throw new Error('too much to read');
    if (score.test(source.text)) return true;
    if (!STAR.test(source.flat)) return false;
    if (readsRaz(source.text, ctes)) return true;
    for (const [name, def] of ctes) if (new RegExp(`\\b${name}\\b`, 'i').test(source.text) && bringsScore(def, ctes)) return true;
    return false;
  });
}

// Whether one SELECT (flat: its own level, one side of a UNION) reads only rows where comprehension is not NULL.
//  - a filter in its WHERE, or in a JOIN's ON, counts;
//  - rows read straight from raz_assessment_data need such a filter: a filtered subquery or WITH table beside the
//    table does not make them assessed only (a filtered count joined to an unfiltered average is the halfway mistake
//    written as a join; added 11 Dec 2026, when review found the first version passed it);
//  - otherwise every subquery or WITH table it reads that can bring comprehension_score must be assessed only, and
//    there must be at least one.
// A WITH table that reads itself (WITH RECURSIVE) is taken as assessed only while it is being worked out: its rows
// come from its other branch, which decides.
function assessedOnly(flat, node, ctes) {
  if (++steps > 5000) throw new Error('too much to read');
  if (NOT_NULL.test(condText(node, clause(flat, 'WHERE', CLAUSE_END)))) return true;
  const from = clause(flat, 'FROM', `WHERE|${CLAUSE_END}`);
  if (NOT_NULL.test(condText(node, from))) return true; // in a JOIN's ON
  if (readsRaz(from, ctes)) return false;
  const sources = [];
  for (const [, n] of from.matchAll(/\(#(\d+)\)/g)) if (isSelect(node.parts[n])) sources.push(node.parts[n]);
  for (const [name, def] of ctes) if (new RegExp(`(?:^|\\b(?:STRAIGHT_)?JOIN|,)\\s*${name}\\b`, 'i').test(from)) sources.push(def);
  const supplying = sources.filter((source) => bringsScore(source, ctes));
  return supplying.length > 0 && supplying.every((source) => selectsAssessedOnly(source, ctes));
}

function selectsAssessedOnly(node, ctes) {
  return remember(assessedMemo, node, ctes, true, () => {
    const { body, ctes: scope } = withList(node, ctes);
    return unionParts(body).every((flat) => assessedOnly(flat, node, scope));
  });
}

// Whether an AVG over comprehension_score somewhere in this bracket keeps the zeros. select: the SELECT it sits in.
function averagesZeros(node, select = null, ctes = new Map()) {
  let pieces = [[node.flat, select]];
  if (isSelect(node)) {
    const w = withList(node, ctes);
    if (w.defs.some((def) => averagesZeros(def, null, w.ctes))) return true;
    ctes = w.ctes;
    pieces = unionParts(w.body).map((flat) => [flat, { flat, node, ctes }]);
  }
  for (const [flat, sel] of pieces) {
    for (const [, n] of flat.matchAll(/\bAVG\s*\(#(\d+)\)/gi)) {
      const arg = node.parts[n].text;
      if (score.test(arg) && !nullsLeftOut(arg) && !(sel && assessedOnly(sel.flat, sel.node, sel.ctes))) return true;
    }
    for (const [, n] of flat.matchAll(/\(#(\d+)\)/g)) if (averagesZeros(node.parts[n], sel, ctes)) return true;
  }
  return false;
}

function razAveragesZeros(sql) {
  if (!SCORE.test(sql || '')) return false;
  steps = 0;
  scoreMemo = new Map();
  assessedMemo = new Map();
  const bare = bareSql(sql);
  const names = [...bare.matchAll(/\bcomprehension_score\s+(?:AS\s+)?([A-Za-z_]\w*)/gi)].map((m) => m[1]).filter((n) => !NOT_A_NAME.has(n.toUpperCase()));
  score = names.length ? new RegExp(`\\b(?:comprehension_score|${[...new Set(names)].join('|')})\\b`, 'i') : SCORE;
  try {
    return averagesZeros(nest(bare));
  } catch {
    return false; // a query too deeply bracketed, or too long, to read is not judged, rather than stopping the night's run
  }
}

const TIMEOUT_RE = /max_execution_time|timeout|timed out|maximum statement execution time/i;

/**
 * answer: the answer text; question: what was asked; database: the chat's database;
 * queries: [{sql, error}] as the answer ran them; reruns: [{sql, text}] the results of running them again now;
 * context: other text Prism had in front of it (the question, the clarify reply, earlier turns).
 */
export function freeChecks({ answer, status, question, database, queries = [], reruns = [], context = [] }) {
  const issues = [];
  const text = String(answer || '').trim();

  if (status === 'stopped') issues.push({ kind: 'stopped', detail: 'The answer was stopped before it finished.' });
  if (!text) issues.push({ kind: 'empty', detail: 'No answer text was written.' });
  else if (queries.length && text.length < 500 && /\b(above|already (given|shown))\b/i.test(text) && !/\n\|.*\|/.test(text)) {
    issues.push({ kind: 'hollow', detail: 'A short answer that points to a table "above" that the person never saw.' });
  }

  const failed = queries.filter((q) => q.error);
  if (failed.length) {
    const timeouts = failed.filter((q) => TIMEOUT_RE.test(q.error)).length;
    issues.push({
      kind: timeouts === failed.length ? 'query_timeout' : 'query_failed',
      detail: `${failed.length} of ${queries.length} queries failed${timeouts ? ` (${timeouts} timed out)` : ''}: ${failed[0].error.slice(0, 160)}`,
      soft: queries.length > failed.length, // a later query may have fixed it
    });
  }

  // Only a query that ran can break a rule (11 Dec 2026). A visit question in a helpdesk chat answered with no query
  // was flagged too, but that is the decline or "ask in a new chat" RULES.md asks for, not a mistake.
  for (const rule of RULE_CHECKS) {
    if (queries.some((q) => !q.error && rule.test({ sql: q.sql, question, database }))) issues.push({ kind: rule.kind, detail: rule.detail });
  }

  // Grounding: figures in the answer that are in none of its query results (as run again now), the question or
  // earlier turns. Data may have changed since the answer was given, so this is a hint for the model review.
  let numbers = null;
  if (text && queries.length) {
    numbers = checkNumbers(text, [...context, ...queries.map((q) => q.sql), ...reruns.map((r) => r.text)]);
    if (numbers.missing) {
      issues.push({
        kind: 'untraced_figures',
        detail: `${numbers.missing} figure(s) not found in the query results: ${numbers.unmatched.map((u) => u.text).join(', ')}`,
        soft: true,
      });
    }
  }
  return { issues, numbers };
}

// A free-check issue that on its own makes the answer suspect, without the model review.
export const isHard = (issue) => !issue.soft && issue.kind !== 'untraced_figures';
