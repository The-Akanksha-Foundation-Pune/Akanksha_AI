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
// OR to the filter itself keeps the blank rows, so that pair is taken out before the test.
const TYPE_DROPS = /\bType`?\s*(?:<>|!=)\s*'Overall Total'|\bNOT\s*\(\s*(?:`?\w+`?\s*\.\s*)?`?Type`?\s*=\s*'Overall Total'\s*\)|\bType`?\s+NOT\s+(?:IN\s*\([^)]*'Overall Total'|LIKE\s+'Overall)/i;
const TYPE_COL = '(?:`?\\w+`?\\s*\\.\\s*)?`?\\bType`?';
const TYPE_TEST = `${TYPE_COL}\\s*(?:(?:<>|!=)\\s*'Overall Total'|NOT\\s+IN\\s*\\([^)]*'Overall Total'[^)]*\\)|NOT\\s+LIKE\\s+'Overall[^']*')`;
const TYPE_NULL = `(?:${TYPE_COL}\\s+IS\\s+NULL\\b|\\bISNULL\\s*\\(\\s*${TYPE_COL}\\s*\\))`;
const TYPE_BLANK_KEPT = new RegExp(`${TYPE_NULL}\\s+OR\\s+${TYPE_TEST}|${TYPE_TEST}\\s+OR\\s+${TYPE_NULL}`, 'gi');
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
// the placeholder zeros. Inside the AVG, a test that leaves the NULL rows out handles it (comprehension IS NOT NULL,
// or IS NULL / ISNULL(...) giving NULL); one that turns them into 0 does not (review, 11 Dec 2026). The score also
// counts under a name the query gives it (comprehension_score AS cs, then AVG(cs)): 7 of the 51 real queries on
// raz_assessment_data by then renamed it.
// A hit is a hint for the reviewing model (it decides alone unless its call fails), so a rare odd form that is right
// but flagged costs less than a miss.

const SCORE = /\bcomprehension_score\b/i;
const NOT_NULL = /\bcomprehension\s+IS\s+NOT\s+NULL\b/i;
const NULLS_LEFT_OUT = new RegExp([
  '\\bcomprehension\\s+IS\\s+NOT\\s+NULL\\b',
  '\\bcomprehension\\s+IS\\s+NULL\\s*(?:THEN\\s+NULL\\b|,\\s*NULL\\b)',
  '\\bcomprehension\\s+IS\\s+NULL\\s+OR\\b(?:(?!\\bTHEN\\b)[\\s\\S])*\\bTHEN\\s+NULL\\b', // ... IS NULL OR attendance = 'A' THEN NULL
  '\\bISNULL\\s*\\(\\s*(?:\\w+\\s*\\.\\s*)?comprehension\\s*\\)\\s*(?:THEN\\s+NULL\\b|,\\s*NULL\\b)',
  '\\bNOT\\s+ISNULL\\s*\\(\\s*(?:\\w+\\s*\\.\\s*)?comprehension\\s*\\)',
].join('|'), 'i');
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
// beside a correctly filtered one was flagged).
const STAR = /\bSELECT\s+(?:DISTINCT\s+)?(?:[^;]*,\s*)?(?:\w+\s*\.\s*)?\*/i;
function bringsScore(source, ctes = new Map(), seen = new Set()) {
  if (score.test(source.text)) return true;
  if (!STAR.test(source.flat)) return false;
  if (/\braz_assessment_data\b/i.test(source.text)) return true;
  for (const [name, def] of ctes) {
    if (!seen.has(name) && new RegExp(`\\b${name}\\b`, 'i').test(source.text) && bringsScore(def, ctes, new Set([...seen, name]))) return true;
  }
  return false;
}
let steps = 0; // work done for one query; a query that would take too long to read is not judged (razAveragesZeros)

// Whether one SELECT (flat: its own level, one side of a UNION) reads only rows where comprehension is not NULL.
//  - a filter in its WHERE, or in a JOIN's ON, counts;
//  - rows read straight from raz_assessment_data need such a filter: a filtered subquery or WITH table beside the
//    table does not make them assessed only (a filtered count joined to an unfiltered average is the halfway mistake
//    written as a join; added 11 Dec 2026, when review found the first version passed it);
//  - otherwise every subquery or WITH table it reads that can bring comprehension_score must be assessed only, and
//    there must be at least one.
// seen: WITH tables already being followed, so one that names itself does not loop.
function assessedOnly(flat, node, ctes, seen) {
  if (++steps > 5000) throw new Error('too much to read');
  if (NOT_NULL.test(condText(node, clause(flat, 'WHERE', CLAUSE_END)))) return true;
  const from = clause(flat, 'FROM', `WHERE|${CLAUSE_END}`);
  if (NOT_NULL.test(condText(node, from))) return true; // in a JOIN's ON
  if (/\braz_assessment_data\b/i.test(from)) return false;
  const sources = [];
  for (const [, n] of from.matchAll(/\(#(\d+)\)/g)) if (isSelect(node.parts[n])) sources.push([node.parts[n], seen]);
  for (const [name, def] of ctes) {
    if (!seen.has(name) && new RegExp(`(?:^|\\b(?:STRAIGHT_)?JOIN|,)\\s*${name}\\b`, 'i').test(from)) sources.push([def, new Set([...seen, name])]);
  }
  const supplying = sources.filter(([source]) => bringsScore(source, ctes));
  return supplying.length > 0 && supplying.every(([source, sn]) => selectsAssessedOnly(source, ctes, sn));
}

function selectsAssessedOnly(node, ctes, seen) {
  const { body, ctes: scope } = withList(node, ctes);
  return unionParts(body).every((flat) => assessedOnly(flat, node, scope, seen));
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
      if (score.test(arg) && !NULLS_LEFT_OUT.test(arg) && !(sel && assessedOnly(sel.flat, sel.node, sel.ctes, new Set()))) return true;
    }
    for (const [, n] of flat.matchAll(/\(#(\d+)\)/g)) if (averagesZeros(node.parts[n], sel, ctes)) return true;
  }
  return false;
}

function razAveragesZeros(sql) {
  if (!SCORE.test(sql || '')) return false;
  steps = 0;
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
