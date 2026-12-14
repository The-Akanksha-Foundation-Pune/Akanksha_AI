// Nightly answer review (user request, 10 Dec 2026: "every day take all the questions asked and the answers
// generated, verify the answers and optimize the accuracy"). Needs migration 019 (and 018).
//
// Every night at 01:30 IST it reviews the previous day's answers (Indian date):
//   1. free checks (checks.js): failed or timed-out queries, stopped, empty or hollow answers, known rule breaks
//      seen in the SQL, and figures that are in none of the query results (each query is run again, read-only,
//      not logged to sql_runs);
//   2. a model review of each answer against its own query results and RULES.md (review.model, default Sonnet,
//      effort review.effort, default low; structured JSON back);
//   3. answers judged wrong, or doubtful with medium or high confidence, go into Admin > Accuracy > Reported
//      answers (answer_reports, source 'nightly'), where a person checks them and can turn them into eval cases;
//   4. one more call turns the day's mistakes into suggested rules (rule_suggestions). A super admin approves,
//      edits or dismisses each; only approved rules are read into Prism's prompt (rules.js), so nothing changes
//      Prism's behaviour by itself.
// The user chose this over re-answering every question (dearer) and over rules applied without a person.
// After each scheduled run a summary is emailed to review.email_to (default vivek.singh@akanksha.org; user
// request, 10 Dec 2026) through mailer.js; a run started by hand sends none unless asked (scripts/review.mjs --email).
//
// Model calls are written to api_requests with no user (nobody's credit) and no message (not a prompt).
// review.max_usd stops a run when it has spent that much; review.max_answers caps how many answers one run reads.
// The laptop and the server share the AI database, so the run takes a MySQL named lock (GET_LOCK) and a day
// that already has a finished run is not reviewed again by the schedule.
//
//   GET  /api/modules/review                  runs, open and approved suggestions, settings state
//   GET  /api/modules/review/runs/:id         one run: every answer reviewed that was not fine
//   POST /api/modules/review/run              { date? }  review a day now (default yesterday), in the background
//   POST /api/modules/review/suggestions/:id  { status?: approved|dismissed|retired|open, title?, ruleText? }
//        a rule that is or was in use (approved or retired) cannot go back to open or dismissed: retire it instead
// All routes are for super admins: they show people's questions.
import { Router } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { appPool, appWrite, getSetting, getNumberSetting } from '../../appDb.js';
import { requireSuperAdmin } from '../auth/index.js';
import { guardedQuery } from '../sql/index.js';
import { renderResult } from '../../schema.js';
import { CLARIFY_PREFIX } from '../clarify/index.js';
import { questionFor, reportsReady } from '../reports/index.js';
import { costOf, priceFor } from '../usage/index.js';
import { rulesText, refreshApprovedRules } from '../../rules.js';
import { freeChecks, isHard } from './checks.js';
import { sendMail, mailReady } from '../../mailer.js';

const client = new Anthropic();
const NEEDS_019 = 'The nightly review needs migration 019';
const LOCK = 'prism_nightly_review';
const MAX_QUERIES = 6;      // queries run again per answer
const ANSWER_CHARS = 12000; // of the answer sent to the review
const RESULT_ROWS = 40;     // rows of each result sent to the review

const clip = (s, n) => (s == null ? null : String(s).slice(0, n));
const parse = (v) => { if (v == null || typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
export const istDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const yesterday = () => istDate(new Date(Date.now() - 86400e3));
// The UTC bounds of an Indian date (messages.created_at is UTC).
const dayBounds = (date) => {
  const start = new Date(Date.parse(`${date}T00:00:00Z`) - 5.5 * 3600e3);
  return [start, new Date(start.getTime() + 86400e3)];
};

let ready = false; // only a positive answer is cached, so applying the migration needs no restart
export async function reviewReady() {
  if (!ready) {
    const [r] = await appPool().query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('review_runs','answer_reviews','rule_suggestions')");
    ready = Number(r[0].n) === 3 && (await reportsReady());
  }
  return ready;
}

// ---------------------------------------------------------------------------------------------------------
// The model review

const VERDICT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'confidence', 'summary', 'issues', 'right_answer', 'rule_gap'],
  properties: {
    verdict: { type: 'string', enum: ['ok', 'doubtful', 'wrong'] },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    summary: { type: 'string', description: 'One or two plain sentences: what is wrong, or why it is fine.' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'detail'],
        properties: {
          kind: { type: 'string', enum: ['wrong_number', 'wrong_data', 'misunderstood', 'incomplete', 'rule_broken', 'unsupported_claim', 'other'] },
          detail: { type: 'string' },
        },
      },
    },
    right_answer: { type: 'string', description: 'The right figure or wording when the results show it; empty when unknown or when the answer is fine.' },
    rule_gap: { type: 'string', description: 'When the mistake could happen again on other questions: the general instruction that would have prevented it, in one or two sentences. Empty otherwise.' },
  },
};

const REVIEW_SYSTEM = () => `You check answers that Prism, the Akanksha Foundation's data assistant, gave to staff questions. Prism answers by running read-only SQL on the foundation's records and must follow the rules below.

For each answer you get the question, the answer, the queries it ran and their results (run again tonight, so a figure that changes daily, such as today's headcount or open tickets, may differ a little from when the answer was given; that alone is not a mistake), and what the automatic checks found.

Judge only what the material shows. When a figure differs from tonight's result, decide from the query and the gap in time whether the data changed or the answer was wrong; if you cannot tell, it is doubtful, not wrong.\n
- wrong: a figure does not follow from the results, the wrong table or database was used, the question was misread, a rule below was broken in a way that changes the answer, or a part of the question was left out.
- doubtful: something looks off but the results do not settle it.
- ok: the answer follows from the results and the rules. A short or plain answer is fine. Declining an out-of-scope question, or asking for details, is fine.
Do not mark an answer wrong for style, length or wording. Do not invent figures: right_answer only from the results shown.
Write rule_gap only for a mistake that would repeat on other questions and that a general instruction would prevent; never a rule about one school, person or date.

Rules Prism follows:
${rulesText()}`;

async function callModel({ system, body, schema, effort, maxTokens = 4000, label }) {
  const model = await getSetting('review.model', 'claude-sonnet-5-5');
  const started = Date.now();
  const response = await client.beta.messages.create({
    model,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], // the rules repeat for every answer
    messages: [{ role: 'user', content: body }],
  }, { timeout: 120e3 });
  const usage = response.usage || {};
  const cost = costOf(usage, await priceFor(response.model || model));
  appWrite(
    `INSERT INTO api_requests (user_id, database_name, model, effort, round_no, stop_reason, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, latency_ms)
     VALUES (NULL, NULL, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    [response.model || model, effort, `${label}:${response.stop_reason}`.slice(0, 32),
     usage.input_tokens || 0, usage.cache_read_input_tokens || 0, usage.cache_creation_input_tokens || 0, usage.output_tokens || 0,
     cost.toFixed(6), Date.now() - started],
  );
  if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') return { data: null, cost, model: response.model || model };
  const text = (response.content || []).find((b) => b.type === 'text')?.text;
  return { data: parse(text), cost, model: response.model || model };
}

// ---------------------------------------------------------------------------------------------------------
// One answer

export async function gather(messageId) {
  const q = await questionFor(messageId);
  if (!q) return null;
  const [[{ status } = {}]] = await appPool().query('SELECT status FROM messages WHERE id = ?', [messageId]);
  const [queries] = await appPool().query('SELECT sql_text AS `sql`, error, database_name FROM sql_runs WHERE message_id = ? ORDER BY id', [messageId]);
  const [earlier] = await appPool().query(
    `SELECT content FROM messages WHERE conversation_id = ? AND role IN ('user','assistant') AND created_at < ? ORDER BY created_at DESC LIMIT 6`,
    [q.conversation_id, q.created_at]);
  return { ...q, status, queries, context: [q.question, q.clarifyReply, ...earlier.map((m) => m.content)].filter(Boolean) };
}

// Runs the answer's successful queries again (read-only, the run_sql rules, not logged), for the grounding
// check and the model review. A query that fails now is noted, not counted against the answer.
async function rerun(item) {
  const out = [];
  for (const q of item.queries.filter((x) => !x.error).slice(-MAX_QUERIES)) {
    try {
      // each query on the database it ran on (a linked database's tables are reached from the answer's own)
      const ctx = { database: q.database_name || item.database_name, user: null, userId: null, noLog: true };
      const result = await guardedQuery(ctx, q.sql, { maxRows: 200, timeoutMs: 20000, linkToMessage: false });
      out.push({ sql: q.sql, text: renderResult({ ...result, rows: result.rows.slice(0, RESULT_ROWS), truncated: result.rowCount > RESULT_ROWS }, result.allRows || result.rows), rows: result.rowCount });
    } catch (err) {
      out.push({ sql: q.sql, text: `(could not be run again tonight: ${clip(err.message, 160)})`, rows: null });
    }
  }
  return out;
}

export async function reviewAnswer(item, { effort }) {
  const reruns = await rerun(item);
  const { issues: checks, numbers } = freeChecks({
    answer: item.content, status: item.status, question: item.question, database: item.database_name,
    queries: item.queries, reruns, context: item.context,
  });
  const body =
    `Database this answer was given on: ${item.database_name || '(none)'}` +
    (item.chat_database && item.chat_database !== item.database_name ? ` (the chat has since moved to ${item.chat_database}; judge the answer on ${item.database_name})` : '') + '\n' +
    `Answer given: ${new Date(item.created_at).toISOString().slice(0, 16).replace('T', ' ')} UTC; results below run again: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. ` +
    `Records such as tickets, visits and staff change during the day, so a small difference in a count of such records is not by itself a mistake.\n` +
    `Question: ${clip(item.question, 2000) || '(not found)'}\n` +
    (item.clarifyReply ? `The person's choices when Prism asked for details:\n${clip(item.clarifyReply, 1000)}\n` : '') +
    `\nAnswer:\n${clip(item.content, ANSWER_CHARS)}\n\n` +
    (item.queries.length
      ? `Queries the answer ran (${item.queries.length}):\n` + item.queries.map((q, i) => `${i + 1}. ${clip(q.sql, 3000)}${q.error ? `\n   FAILED: ${clip(q.error, 300)}` : ''}`).join('\n') + '\n\n' +
        `Results, run again tonight:\n` + reruns.map((r) => `--- ${clip(r.sql, 300)}\n${r.text}`).join('\n\n') + '\n\n'
      : 'The answer ran no queries.\n\n') +
    `Automatic checks: ${checks.length ? checks.map((c) => `${c.kind}: ${c.detail}`).join(' | ') : 'nothing found'}`;

  let review = null, cost = 0, model = null;
  try {
    ({ data: review, cost, model } = await callModel({ system: REVIEW_SYSTEM(), body, schema: VERDICT_SCHEMA, effort, label: 'review' }));
  } catch (err) {
    console.warn('[review] model call failed:', err.message);
  }
  let verdict = review?.verdict;
  if (!verdict) verdict = checks.some(isHard) ? 'doubtful' : 'skipped'; // no model answer: the free checks decide
  return {
    verdict,
    confidence: review?.confidence || null,
    summary: review?.summary || (checks.length ? checks.map((c) => c.detail).join(' ') : null),
    checks: { issues: checks, numbers: numbers?.missing ? numbers : null },
    issues: review?.issues || [],
    rightAnswer: review?.right_answer || null,
    ruleGap: review?.rule_gap || '',
    cost, model,
  };
}

const flagged = (r) => r.verdict === 'wrong' || (r.verdict === 'doubtful' && ['medium', 'high'].includes(r.confidence)) || (r.verdict === 'doubtful' && !r.confidence);
const REASON_OF = { wrong_number: 'wrong_number', wrong_data: 'wrong_data', misunderstood: 'misunderstood', incomplete: 'incomplete' };

// ---------------------------------------------------------------------------------------------------------
// Rule suggestions from a day's mistakes

const SUGGEST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['suggestions'],
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'rule_text', 'why', 'answer_numbers'],
        properties: {
          title: { type: 'string' },
          rule_text: { type: 'string', description: 'The rule as Prism will read it: one Markdown bullet starting with a bold topic, like the rules file.' },
          why: { type: 'string', description: 'Which of the mistakes it would have prevented, in plain words.' },
          answer_numbers: { type: 'array', items: { type: 'integer' } },
        },
      },
    },
  },
};

async function suggestRules(runId, mistakes, { effort }) {
  const [current] = await appPool().query("SELECT title, rule_text, status FROM rule_suggestions WHERE status IN ('open','approved') ORDER BY id DESC LIMIT 40");
  const system =
    `You improve the rules that Prism, the Akanksha Foundation's data assistant, reads before answering. You get the mistakes found in one day's answers and propose at most 3 new rules that would prevent them from happening again.\n` +
    `A rule must be general (it applies to every question of that kind), must not repeat or contradict a rule Prism already has, and must say exactly what to do (which table, which filter, how to count), in the same style as the rules file. ` +
    `No rule for a one-off slip, for one school or person, or for something the data cannot show. Propose nothing when nothing general is needed.\n\n` +
    `Rules Prism already has:\n${rulesText()}\n\n` +
    (current.length ? `Rules already proposed and waiting or approved (do not repeat them):\n${current.map((s) => `- [${s.status}] ${s.title}: ${clip(s.rule_text, 400)}`).join('\n')}\n` : '');
  const body = mistakes.map((m, i) =>
    `${i + 1}. Database ${m.database_name}. Question: ${clip(m.question, 500)}\n   What was wrong: ${clip(m.summary, 600)}\n   Suggested by the review: ${clip(m.ruleGap, 400)}`).join('\n\n');
  const { data, cost } = await callModel({ system, body, schema: SUGGEST_SCHEMA, effort, maxTokens: 6000, label: 'suggest' });
  let added = 0;
  for (const s of (data?.suggestions || []).slice(0, 3)) {
    const ids = (s.answer_numbers || []).map((n) => mistakes[n - 1]?.messageId).filter(Boolean);
    if (!s.title?.trim() || !s.rule_text?.trim()) continue;
    await appPool().query('INSERT INTO rule_suggestions (run_id, title, rule_text, why, message_ids) VALUES (?, ?, ?, ?, ?)',
      [runId, clip(s.title.trim(), 200), clip(s.rule_text.trim(), 4000), clip(s.why, 2000), JSON.stringify(ids)]);
    added++;
  }
  return { added, cost };
}

// ---------------------------------------------------------------------------------------------------------
// A run

let running = null; // { runId, date } while a run is going in this process

/**
 * Review one Indian date. dryRun = nothing is written except the model calls' api_requests rows; the results come
 * back instead (used by scripts/review.mjs to try it). limit = review only the first n answers.
 */
export async function runReview({ date = yesterday(), startedBy = null, dryRun = false, limit = null, scheduled = false, email = scheduled } = {}) {
  if (!dryRun && !(await reviewReady())) throw Object.assign(new Error(NEEDS_019), { status: 503 });
  if (running) throw Object.assign(new Error(`A review of ${running.date} is already running`), { status: 409 });
  const conn = await appPool().getConnection();
  let runId = null;
  try {
    const [[lock]] = await conn.query('SELECT GET_LOCK(?, 0) AS got', [LOCK]);
    if (!Number(lock.got)) throw Object.assign(new Error('A review is already running on another server'), { status: 409 });
    if (scheduled) {
      const [[done]] = await conn.query("SELECT COUNT(*) AS n FROM review_runs WHERE review_date = ? AND status = 'done'", [date]);
      if (Number(done.n)) return { skipped: true };
    }
    running = { date };
    const effort = await getSetting('review.effort', 'low');
    const maxAnswers = await getNumberSetting('review.max_answers', 150);
    const maxUsd = await getNumberSetting('review.max_usd', 3);
    const [from, to] = dayBounds(date);
    const [answers] = await conn.query(
      `SELECT m.id FROM messages m
        WHERE m.role = 'assistant' AND m.status IN ('complete','stopped') AND m.created_at >= ? AND m.created_at < ?
          AND LOCATE(?, m.content) = 0
        ORDER BY m.created_at`, [from, to, CLARIFY_PREFIX]);
    const ids = answers.map((a) => a.id).slice(0, limit || maxAnswers);
    if (!dryRun) {
      const [r] = await conn.query('INSERT INTO review_runs (review_date, started_by, answers_total, model) VALUES (?, ?, ?, ?)',
        [date, startedBy, answers.length, await getSetting('review.model', 'claude-sonnet-5-5')]);
      runId = r.insertId;
      running.runId = runId;
    }

    let spent = 0, checked = 0, note = answers.length > ids.length ? `Read the first ${ids.length} of ${answers.length} answers (review.max_answers).` : null;
    const results = [];
    for (const id of ids) {
      if (spent >= maxUsd) { note = `Stopped after ${checked} answers: the run reached review.max_usd ($${maxUsd}).`; break; }
      const item = await gather(id);
      if (!item) continue;
      const r = await reviewAnswer(item, { effort });
      spent += r.cost;
      checked++;
      results.push({ messageId: id, database_name: item.database_name, question: item.question, ...r });
      if (dryRun) continue;
      await conn.query(
        `INSERT INTO answer_reviews (run_id, message_id, verdict, confidence, summary, checks, issues, right_answer, cost_usd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE run_id = VALUES(run_id), verdict = VALUES(verdict), confidence = VALUES(confidence), summary = VALUES(summary),
           checks = VALUES(checks), issues = VALUES(issues), right_answer = VALUES(right_answer), cost_usd = VALUES(cost_usd), created_at = NOW()`,
        [runId, id, r.verdict, r.confidence, clip(r.summary, 4000), JSON.stringify(r.checks), JSON.stringify(r.issues), clip(r.rightAnswer, 2000), r.cost.toFixed(6)]);
      if (flagged(r)) {
        // Into the review queue, unless someone already reported this answer (their report is kept as it is).
        const reason = REASON_OF[r.issues[0]?.kind] || (r.checks.issues.some((c) => c.kind.startsWith('rule_')) ? 'wrong_data' : 'other');
        const comment = [r.summary, r.rightAnswer ? `Right answer, per the review: ${r.rightAnswer}` : null].filter(Boolean).join('\n');
        await conn.query(
          `INSERT IGNORE INTO answer_reports (message_id, conversation_id, asked_by, source, database_name, question, answer, reason, comment, case_extra)
           VALUES (?, ?, ?, 'nightly', ?, ?, ?, ?, ?, ?)`,
          [id, item.conversation_id, item.user_id, item.database_name, item.question, item.content, reason, clip(comment, 2000),
            JSON.stringify(item.clarifyReply ? { clarify_reply: item.clarifyReply } : {})]);
      }
      await conn.query('UPDATE review_runs SET answers_checked = ?, flagged = ?, cost_usd = ? WHERE id = ?',
        [checked, results.filter(flagged).length, spent.toFixed(6), runId]);
    }

    const mistakes = results.filter((r) => flagged(r) && r.ruleGap);
    let suggestions = 0;
    if (mistakes.length && !dryRun && spent < maxUsd) {
      const s = await suggestRules(runId, mistakes, { effort: 'medium' }).catch((err) => { console.warn('[review] suggestions failed:', err.message); return { added: 0, cost: 0 }; });
      suggestions = s.added;
      spent += s.cost;
    }
    if (!dryRun) {
      await conn.query("UPDATE review_runs SET status = 'done', answers_checked = ?, flagged = ?, suggestions = ?, cost_usd = ?, note = ?, finished_at = NOW() WHERE id = ?",
        [checked, results.filter(flagged).length, suggestions, spent.toFixed(6), note, runId]);
    }
    const summary = { runId, date, total: answers.length, checked, flagged: results.filter(flagged).length, suggestions, cost: spent, note };
    if (email && !dryRun) await emailSummary(summary, results, conn).catch((err) => console.warn('[review] email not sent:', err.message));
    return { ...summary, results: dryRun ? results : undefined };
  } catch (err) {
    if (runId) await conn.query("UPDATE review_runs SET status = 'failed', note = ?, finished_at = NOW() WHERE id = ?", [clip(err.message, 1000), runId]).catch(() => {});
    if (email && runId) await emailFailure(date, err).catch(() => {});
    throw err;
  } finally {
    running = null;
    await conn.query('SELECT RELEASE_LOCK(?)', [LOCK]).catch(() => {});
    conn.release();
  }
}

// ---------------------------------------------------------------------------------------------------------
// The summary email

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const short = (t, n) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const appLink = () => (process.env.CLIENT_URL || '').replace(/\/+$/, '');

// Builds the email for a finished run. Exported so the script can show it without sending.
export function summaryEmail(summary, results, newRules = []) {
  const bad = results.filter(flagged).sort((a, b) => (a.verdict === 'wrong' ? 0 : 1) - (b.verdict === 'wrong' ? 0 : 1));
  const day = new Date(`${summary.date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const subject = `Prism nightly review, ${day}: ${summary.flagged} of ${summary.checked} answers flagged`;
  const counts = ['ok', 'doubtful', 'wrong', 'skipped'].map((v) => [v, results.filter((r) => r.verdict === v).length]);
  const head = `${summary.checked} of ${summary.total} answers reviewed: ${counts.map(([v, n]) => `${n} ${v === 'ok' ? 'fine' : v === 'skipped' ? 'not reviewed' : v}`).join(', ')}. Cost $${summary.cost.toFixed(2)}.`;
  const items = bad.slice(0, 15).map((r) => ({
    label: `${r.verdict === 'wrong' ? 'Wrong' : 'Doubtful'}${r.confidence ? ` (${r.confidence})` : ''} · ${r.database_name || ''}`,
    question: short(r.question, 160),
    summary: short(r.summary, 320),
    right: r.rightAnswer ? short(r.rightAnswer, 200) : '',
  }));
  const where = appLink() ? `${appLink()}/ (Admin > Accuracy)` : 'Admin > Accuracy in Prism';
  const footer = 'This email holds questions colleagues asked Prism. Please do not forward it. The review can be wrong: check each flagged answer before acting on it.';

  const text = [
    `Prism checked the answers given on ${day}.`, head, summary.note || '', '',
    bad.length ? `Flagged answers (in Reported answers):` : 'No answer was flagged.',
    ...items.map((i, n) => `${n + 1}. ${i.label}\n   Q: ${i.question}\n   ${i.summary}${i.right ? `\n   Right answer, per the review: ${i.right}` : ''}`),
    bad.length > items.length ? `…and ${bad.length - items.length} more.` : '', '',
    newRules.length ? `Suggested rules waiting for approval:\n${newRules.map((t) => `- ${t}`).join('\n')}` : 'No new rules suggested.', '',
    `Review them in ${where}.`, '', footer,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');

  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:680px">
<p>Prism checked the answers given on <b>${esc(day)}</b>.<br>${esc(head)}${summary.note ? `<br><i>${esc(summary.note)}</i>` : ''}</p>
${bad.length ? `<h3 style="font-size:15px;margin:18px 0 6px">Flagged answers (${bad.length}), now in Reported answers</h3>
<ol style="padding-left:20px">${items.map((i) => `<li style="margin-bottom:10px"><b>${esc(i.label)}</b><br>${esc(i.question)}<br><span style="color:#555">${esc(i.summary)}</span>${i.right ? `<br><span style="color:#555">Right answer, per the review: ${esc(i.right)}</span>` : ''}</li>`).join('')}</ol>
${bad.length > items.length ? `<p>…and ${bad.length - items.length} more.</p>` : ''}` : '<p>No answer was flagged.</p>'}
${newRules.length ? `<h3 style="font-size:15px;margin:18px 0 6px">Suggested rules waiting for approval</h3><ul>${newRules.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p>No new rules suggested.</p>'}
<p>Review them in ${appLink() ? `<a href="${esc(appLink())}/">Prism</a> (Admin &gt; Accuracy)` : 'Admin &gt; Accuracy in Prism'}.</p>
<p style="color:#888;font-size:12px">${esc(footer)}</p></div>`;
  return { subject, text, html };
}

async function emailSummary(summary, results, conn) {
  const to = String(await getSetting('review.email_to', 'vivek.singh@akanksha.org')).trim();
  if (!to || !mailReady()) return;
  const [rules] = summary.runId ? await conn.query('SELECT title FROM rule_suggestions WHERE run_id = ? ORDER BY id', [summary.runId]) : [[]];
  const mail = summaryEmail(summary, results, rules.map((r) => r.title));
  if (await sendMail({ to, ...mail })) console.log(`[review] summary emailed to ${to}`);
}

async function emailFailure(date, err) {
  const to = String(await getSetting('review.email_to', 'vivek.singh@akanksha.org')).trim();
  if (!to || !mailReady()) return;
  await sendMail({ to, subject: `Prism nightly review for ${date} failed`, text: `The nightly review of ${date} stopped with an error:\n\n${clip(err.message, 1000)}\n\nIt can be run again from Admin > Accuracy > Nightly review.` });
}

// ---------------------------------------------------------------------------------------------------------
// Schedule: 01:30 IST (20:00 UTC), yesterday's answers. review.nightly = 0 turns it off.

function msUntilNextRun() {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 20, 0, 0));
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next - now;
}
async function tick() {
  try {
    if (String(await getSetting('review.nightly', '1')) !== '0' && String(await getSetting('module.review.enabled', '1')) !== '0' && (await reviewReady())) {
      const r = await runReview({ scheduled: true });
      if (!r.skipped) console.log(`[review] ${r.date}: ${r.checked} answers, ${r.flagged} flagged, ${r.suggestions} suggestions, $${r.cost.toFixed(3)}`);
    }
  } catch (err) {
    console.warn('[review]', err.message);
  }
  setTimeout(tick, msUntilNextRun()).unref();
}
if (!process.env.PRISM_NO_SCHEDULE) setTimeout(tick, msUntilNextRun()).unref();

// ---------------------------------------------------------------------------------------------------------
// Routes

const routes = Router();
routes.use(requireSuperAdmin);

routes.get('/', async (_req, res) => {
  try {
    if (!(await reviewReady())) return res.json({ enabled: false, message: NEEDS_019 });
    const [runs] = await appPool().query(
      "SELECT id, DATE_FORMAT(review_date, '%Y-%m-%d') AS date, status, answers_total, answers_checked, flagged, suggestions, cost_usd, model, note, started_at, finished_at FROM review_runs ORDER BY id DESC LIMIT 30");
    const [suggestions] = await appPool().query(
      "SELECT id, run_id, title, rule_text, why, message_ids, status, decided_at, created_at FROM rule_suggestions WHERE status IN ('open','approved') ORDER BY status = 'open' DESC, id DESC");
    res.json({
      enabled: true,
      nightly: String(await getSetting('review.nightly', '1')) !== '0',
      running: running?.date || null,
      runs,
      suggestions: suggestions.map((s) => ({ ...s, message_ids: parse(s.message_ids) || [] })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

routes.get('/runs/:id', async (req, res) => {
  try {
    if (!(await reviewReady())) return res.status(503).json({ error: NEEDS_019 });
    const [[run]] = await appPool().query("SELECT id, DATE_FORMAT(review_date, '%Y-%m-%d') AS date, status, answers_total, answers_checked, flagged, suggestions, cost_usd, note FROM review_runs WHERE id = ?", [req.params.id]);
    if (!run) return res.status(404).json({ error: 'No such run' });
    const [rows] = await appPool().query(
      `SELECT ar.message_id, ar.verdict, ar.confidence, ar.summary, ar.checks, ar.issues, ar.right_answer, c.database_name,
              (SELECT u.content FROM messages u WHERE u.conversation_id = m.conversation_id AND u.role = 'user' AND u.created_at <= m.created_at ORDER BY u.created_at DESC LIMIT 1) AS question,
              rep.id AS report_id, rep.status AS report_status
         FROM answer_reviews ar
         JOIN messages m ON m.id = ar.message_id
         JOIN conversations c ON c.id = m.conversation_id
         LEFT JOIN answer_reports rep ON rep.message_id = ar.message_id
        WHERE ar.run_id = ? AND ar.verdict <> 'ok'
        ORDER BY FIELD(ar.verdict, 'wrong', 'doubtful', 'skipped'), ar.id`, [run.id]);
    const [counts] = await appPool().query('SELECT verdict, COUNT(*) AS n FROM answer_reviews WHERE run_id = ? GROUP BY verdict', [run.id]);
    res.json({
      run,
      counts: Object.fromEntries(counts.map((c) => [c.verdict, Number(c.n)])),
      reviews: rows.map((r) => ({ ...r, question: clip(r.question, 600), checks: parse(r.checks), issues: parse(r.issues) })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

routes.post('/run', async (req, res) => {
  const date = req.body?.date || yesterday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > istDate()) return res.status(400).json({ error: 'Give a date up to today, as YYYY-MM-DD' });
  if (!(await reviewReady().catch(() => false))) return res.status(503).json({ error: NEEDS_019 });
  if (running) return res.status(409).json({ error: `A review of ${running.date} is already running` });
  // Runs in the background (a day takes a few minutes); the panel polls GET /.
  runReview({ date, startedBy: req.user?.id ?? null })
    .then((r) => console.log(`[review] ${date} by hand: ${r.checked} answers, ${r.flagged} flagged, $${r.cost.toFixed(3)}`))
    .catch((err) => console.warn('[review]', err.message));
  res.status(202).json({ started: date });
});

const STATUSES = ['open', 'approved', 'dismissed', 'retired'];
// A rule once approved stays approved or retired (11 Dec 2026). Sent back to open or dismissed, it left Prism's prompt
// with no record that it had been in use, and the answer-reuse cut-off (rules.js: the latest change to an approved or
// retired rule) could fall back to an older time. A panel left open on an old list could do that, by pressing Dismiss
// on a suggestion another super admin had approved meanwhile. Retire is how a rule in use is stopped.
const IN_USE = ['approved', 'retired'];
const BACKWARD = ['open', 'dismissed'];
const keptInUse = (current) => (current === 'retired'
  ? 'This rule was approved and later retired, so it cannot be dismissed or reopened. Reload the page to see the current list.'
  : 'This rule has already been approved and is in use, so it cannot be dismissed or reopened. Reload the page; to stop Prism using it, retire it.');
routes.post('/suggestions/:id', async (req, res) => {
  try {
    if (!(await reviewReady())) return res.status(503).json({ error: NEEDS_019 });
    const { status, title, ruleText } = req.body || {};
    if (status && !STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status' });
    if (ruleText != null && !String(ruleText).trim()) return res.status(400).json({ error: 'The rule cannot be empty' });
    const sets = [], args = [];
    if (title != null) { sets.push('title = ?'); args.push(clip(String(title).trim(), 200)); }
    if (ruleText != null) { sets.push('rule_text = ?'); args.push(clip(String(ruleText).trim(), 4000)); }
    if (status) { sets.push('status = ?', 'decided_by = ?', 'decided_at = NOW()'); args.push(status, req.user?.id ?? null); }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to change' });
    const [[row]] = await appPool().query('SELECT status FROM rule_suggestions WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ error: 'No such suggestion' });
    const backward = BACKWARD.includes(status);
    if (backward && IN_USE.includes(row.status)) return res.status(400).json({ error: keptInUse(row.status) });
    // The same test in the UPDATE, for a rule approved by someone else between the two queries.
    const [r] = await appPool().query(
      `UPDATE rule_suggestions SET ${sets.join(', ')} WHERE id = ?${backward ? " AND status NOT IN ('approved','retired')" : ''}`,
      [...args, req.params.id]);
    if (!r.affectedRows) return backward ? res.status(400).json({ error: keptInUse('approved') }) : res.status(404).json({ error: 'No such suggestion' });
    await refreshApprovedRules(); // an approved, edited or retired rule reaches the next question at once
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default { name: 'review', order: 96, routes };
