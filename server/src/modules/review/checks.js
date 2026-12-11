// The free checks of the nightly review: plain code, no model call. Each returns issues as {kind, detail}.
// Kept apart from index.js so they can be tested without a database (checks.test.mjs).
import { checkNumbers } from '../../numberCheck.js';

// Known mistakes, each tied to a rule in server/prompts/RULES.md: the query shows the rule was not followed.
// Add one here when a rule is added for a mistake that can be seen in the SQL itself.
export const RULE_CHECKS = [
  {
    kind: 'rule_raz_comprehension',
    test: ({ sql }) => /AVG\s*\(\s*[\w.`]*comprehension_score/i.test(sql) && !/comprehension\s+IS\s+NOT\s+NULL/i.test(sql),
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
    kind: 'rule_visits_helpdesk',
    test: ({ question, database }) => database === 'IT_helpdesk' && /\bvisit/i.test(question || ''),
    detail: 'A question about visits was answered from IT_helpdesk (tickets). RULES.md: visits are in tether_forms.it_visit_submissions.',
  },
  {
    kind: 'rule_consultant_copy',
    test: ({ sql, database }) => database === 'AFDW' && /\bconsultant_\w+/i.test(sql),
    detail: 'Read the old consultant_* copies in AFDW. RULES.md: consultant questions are answered from consultant_mgmt.',
  },
];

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

  for (const rule of RULE_CHECKS) {
    const hit = queries.some((q) => !q.error && rule.test({ sql: q.sql, question, database }))
      || (!queries.length && rule.kind === 'rule_visits_helpdesk' && rule.test({ sql: '', question, database }));
    if (hit) issues.push({ kind: rule.kind, detail: rule.detail });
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
