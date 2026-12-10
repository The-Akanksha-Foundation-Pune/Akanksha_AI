// Wrong-answer reports (user request, 9 Dec 2026, from the accuracy review). Needs migration 018.
//
// An answer gets a report when the person who asked gives it a thumbs down (the dialog asks what was wrong),
// or when a super admin marks it wrong from Admin > Questions. Super admins review the reports in
// Admin > Accuracy: write the right answer and a reference SELECT that works it out from the data at run
// time, test that query, and add the question to the eval set. `npm run eval` then asks it with the cases in
// eval/cases.json (savedEvalCases), so a fixed mistake stays fixed.
//
//   GET    /api/modules/reports?status=open|in_eval|dismissed|all   reports, newest first, with counts
//   GET    /api/modules/reports/:id                                  one report, with the queries the answer ran
//   POST   /api/modules/reports              { messageId, reason?, comment? }  a super admin marks an answer wrong
//   POST   /api/modules/reports/:id          { status?, question?, clarifyReply?, correctAnswer?, referenceSql?, expect?, extra? }
//   POST   /api/modules/reports/test-sql     { database, sql }  runs a reference SELECT under the same rules as run_sql
//
// Everything here shows one person's question to someone else, so the routes are for super admins only, like
// Admin > Questions. Writing is limited to answer_reports; nothing changes a chat.
import { Router } from 'express';
import { appPool, appWrite } from '../../appDb.js';
import { requireSuperAdmin } from '../auth/index.js';
import { guardedQuery } from '../sql/index.js';
import { CLARIFY_PREFIX } from '../clarify/index.js';

export const REASONS = {
  wrong_number: 'A figure is wrong',
  wrong_data: 'It used the wrong data',
  misunderstood: 'It misunderstood the question',
  incomplete: 'Something is missing',
  other: 'Something else',
};
export const cleanReason = (r) => (Object.hasOwn(REASONS, r) ? r : null);

const parse = (v) => { if (v == null || typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));
const noTable = (err) => err?.code === 'ER_NO_SUCH_TABLE';
const NEEDS_018 = 'Wrong-answer reports need migration 018';

let ready = false; // only a positive answer is cached, so applying the migration needs no restart
export async function reportsReady() {
  if (!ready) {
    const [r] = await appPool().query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'answer_reports'");
    ready = Number(r[0].n) > 0;
  }
  return ready;
}

// The question an answer replied to. When the answer came after Prism's clarifying questions, the question is
// the one asked before them, and the person's choices are kept as the clarify reply, so an eval run can give
// the same choices.
export async function questionFor(messageId) {
  const [[msg]] = await appPool().query(
    `SELECT m.id, m.conversation_id, m.content, m.created_at, c.user_id, c.database_name AS chat_database
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = ? AND m.role = 'assistant'`, [messageId]);
  if (!msg) return null;
  // The database this answer was given on. A chat in Auto mode can switch database for a later question, so
  // conversations.database_name may be another one by now (10 Dec 2026: the nightly review called three answers
  // wrong for refusing "AFDW" when they had been answered on dr_workspace and akanksha_production).
  // The model calls record it per answer; a reused answer has none, so the chat's database is the fallback.
  const [[used]] = await appPool().query(
    'SELECT database_name FROM api_requests WHERE message_id = ? AND database_name IS NOT NULL ORDER BY id DESC LIMIT 1', [messageId]);
  msg.database_name = used?.database_name || msg.chat_database;
  const [before] = await appPool().query(
    `SELECT role, content FROM messages
      WHERE conversation_id = ? AND role IN ('user','assistant') AND (created_at < ? OR (created_at = ? AND id < ?))
      ORDER BY created_at DESC, id DESC LIMIT 3`,
    [msg.conversation_id, msg.created_at, msg.created_at, msg.id]);
  let question = before[0]?.role === 'user' ? before[0].content : null;
  let clarifyReply = null;
  if (question && before[1]?.role === 'assistant' && String(before[1].content).includes(CLARIFY_PREFIX) && before[2]?.role === 'user') {
    clarifyReply = question;
    question = before[2].content;
  }
  return { ...msg, question, clarifyReply };
}

// Called by the learned module when someone gives an answer a thumbs down. Never throws: feedback must still
// be saved when this table is missing.
export async function reportFromFeedback({ messageId, userId, reason, comment }) {
  try {
    if (!(await reportsReady())) return null;
    const q = await questionFor(messageId);
    if (!q) return null;
    await appPool().query(
      `INSERT INTO answer_reports (message_id, conversation_id, asked_by, reported_by, source, database_name, question, answer, reason, comment, case_extra)
       VALUES (?, ?, ?, ?, 'feedback', ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE reason = VALUES(reason), comment = VALUES(comment),
         status = IF(status = 'dismissed', 'open', status)`,
      [messageId, q.conversation_id, q.user_id, userId ?? null, q.database_name, q.question, q.content, cleanReason(reason), clip(comment, 2000),
        JSON.stringify(q.clarifyReply ? { clarify_reply: q.clarifyReply } : {})]);
    return true;
  } catch (err) {
    console.error('answer report:', err.message);
    return null;
  }
}

// The thumbs up after a thumbs down: the person changed their mind, so an open report from them goes away.
export async function withdrawFeedbackReport(messageId) {
  if (!(await reportsReady().catch(() => false))) return;
  appWrite("UPDATE answer_reports SET status = 'dismissed' WHERE message_id = ? AND source = 'feedback' AND status = 'open'", [messageId]);
}

// Reports added to the eval set, as eval cases (same shape as eval/cases.json). Empty when the table is missing.
export async function savedEvalCases() {
  try {
    if (!(await reportsReady())) return [];
    const [rows] = await appPool().query("SELECT * FROM answer_reports WHERE status = 'in_eval' ORDER BY id");
    return rows.map((r) => {
      const extra = parse(r.case_extra) || {};
      return {
        id: `report-${r.id}`,
        tags: ['reported', ...(extra.tags || [])],
        database: r.database_name,
        question: r.question,
        ...(r.reference_sql ? { reference_sql: r.reference_sql, expect: parse(r.expect) || {} } : {}),
        ...Object.fromEntries(Object.entries(extra).filter(([k]) => ['uses_tables', 'avoids_tables', 'includes', 'excludes', 'clarify_reply', 'no_failed_queries'].includes(k))),
        why: [r.correct_answer && `Right answer: ${r.correct_answer}`, r.comment && `Reported: ${r.comment}`].filter(Boolean).join(' ') || 'Reported as wrong.',
      };
    });
  } catch (err) {
    console.error('saved eval cases:', err.message);
    return [];
  }
}

const router = Router();
router.use(requireSuperAdmin);
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (noTable(err)) return res.status(503).json({ error: NEEDS_018, unavailable: true });
    res.status(err.status || 500).json({ error: err.message });
  }
};
const fail = (status, message) => Object.assign(new Error(message), { status });

router.get('/', wrap(async (req, res) => {
  if (!(await reportsReady())) return res.json({ enabled: false, reports: [], counts: {}, reasons: REASONS });
  const status = ['open', 'in_eval', 'dismissed'].includes(req.query.status) ? req.query.status : req.query.status === 'all' ? null : 'open';
  const [rows] = await appPool().query(
    `SELECT r.id, r.message_id, r.source, r.database_name, r.question, r.reason, r.comment, r.status, r.correct_answer,
            r.reference_sql IS NOT NULL AS has_sql, r.created_at, r.reviewed_at,
            a.name AS asked_name, a.email AS asked_email, p.name AS reported_name, p.email AS reported_email
       FROM answer_reports r
       LEFT JOIN users a ON a.id = r.asked_by
       LEFT JOIN users p ON p.id = r.reported_by
      ${status ? 'WHERE r.status = ?' : ''}
      ORDER BY r.created_at DESC LIMIT 200`, status ? [status] : []);
  const [counts] = await appPool().query('SELECT status, COUNT(*) AS n FROM answer_reports GROUP BY status');
  res.json({ enabled: true, reports: rows.map((r) => ({ ...r, has_sql: !!r.has_sql })), counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])), reasons: REASONS });
}));

router.post('/test-sql', wrap(async (req, res) => {
  const { database, sql } = req.body || {};
  if (!database || !String(sql || '').trim()) throw fail(400, 'database and sql are required');
  const ctx = { database, user: req.user, userId: req.user?.id ?? null, conversationId: null, messageId: null, noLog: true };
  const t0 = Date.now();
  const result = await guardedQuery(ctx, String(sql).trim(), { maxRows: 50, timeoutMs: 20000, linkToMessage: false });
  res.json({ rows: result.rows, rowCount: result.rowCount, truncated: !!result.truncated, ms: Date.now() - t0 });
}));

router.get('/:id', wrap(async (req, res) => {
  const [[r]] = await appPool().query('SELECT * FROM answer_reports WHERE id = ?', [req.params.id]);
  if (!r) throw fail(404, 'No such report');
  const [queries] = await appPool().query('SELECT sql_text, row_count, error FROM sql_runs WHERE message_id = ? ORDER BY id', [r.message_id]);
  res.json({ report: { ...r, expect: parse(r.expect), case_extra: parse(r.case_extra) }, queries, reasons: REASONS });
}));

router.post('/', wrap(async (req, res) => {
  if (!(await reportsReady())) throw fail(503, NEEDS_018);
  const { messageId, reason, comment } = req.body || {};
  const q = messageId ? await questionFor(String(messageId)) : null;
  if (!q) throw fail(404, 'No such answer');
  await appPool().query(
    `INSERT INTO answer_reports (message_id, conversation_id, asked_by, reported_by, source, database_name, question, answer, reason, comment, case_extra)
     VALUES (?, ?, ?, ?, 'admin', ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE reason = COALESCE(VALUES(reason), reason),
       comment = IF(VALUES(comment) IS NULL OR VALUES(comment) = '', comment, VALUES(comment)),
       status = IF(status = 'dismissed', 'open', status)`,
    [q.id, q.conversation_id, q.user_id, req.user.id, q.database_name, q.question, q.content, cleanReason(reason), clip(comment, 2000),
      JSON.stringify(q.clarifyReply ? { clarify_reply: q.clarifyReply } : {})]);
  const [[row]] = await appPool().query('SELECT id FROM answer_reports WHERE message_id = ?', [q.id]);
  res.json({ ok: true, id: row.id });
}));

router.post('/:id', wrap(async (req, res) => {
  const [[r]] = await appPool().query('SELECT * FROM answer_reports WHERE id = ?', [req.params.id]);
  if (!r) throw fail(404, 'No such report');
  const b = req.body || {};
  const next = {
    status: b.status ?? r.status,
    question: b.question !== undefined ? clip(String(b.question).trim(), 4000) : r.question,
    correct_answer: b.correctAnswer !== undefined ? clip(String(b.correctAnswer).trim(), 4000) || null : r.correct_answer,
    reference_sql: b.referenceSql !== undefined ? String(b.referenceSql || '').trim().replace(/;+\s*$/, '') || null : r.reference_sql,
    expect: b.expect !== undefined ? b.expect : parse(r.expect),
    extra: { ...(parse(r.case_extra) || {}) },
  };
  if (!['open', 'in_eval', 'dismissed'].includes(next.status)) throw fail(400, 'status must be open, in_eval or dismissed');
  if (b.clarifyReply !== undefined) { if (String(b.clarifyReply || '').trim()) next.extra.clarify_reply = clip(String(b.clarifyReply).trim(), 2000); else delete next.extra.clarify_reply; }
  for (const k of ['includes', 'excludes', 'uses_tables', 'avoids_tables']) {
    if (b.extra?.[k] !== undefined) {
      const list = (Array.isArray(b.extra[k]) ? b.extra[k] : String(b.extra[k]).split(',')).map((s) => String(s).trim()).filter(Boolean).slice(0, 20);
      if (list.length) next.extra[k] = list; else delete next.extra[k];
    }
  }
  if (next.expect != null && (typeof next.expect !== 'object' || Array.isArray(next.expect))) throw fail(400, 'expect must be an object');
  if (next.status === 'in_eval') {
    if (!next.question) throw fail(400, 'An eval question needs the question text');
    if (!next.reference_sql && !next.extra.includes?.length) throw fail(400, 'To add it to the eval set, give a reference query, or words the right answer must contain');
    if (next.reference_sql) { // it must run, and return something, before it can judge answers
      const ctx = { database: r.database_name, user: req.user, userId: req.user?.id ?? null, noLog: true };
      const result = await guardedQuery(ctx, next.reference_sql, { maxRows: 5, timeoutMs: 20000, linkToMessage: false })
        .catch((err) => { throw fail(400, `The reference query failed: ${err.message}`); });
      if (!result.rowCount) throw fail(400, 'The reference query returned no rows, so it cannot check an answer');
    }
  }
  const reviewed = next.status !== r.status || b.correctAnswer !== undefined || b.referenceSql !== undefined;
  await appPool().query(
    `UPDATE answer_reports SET status = ?, question = ?, correct_answer = ?, reference_sql = ?, expect = ?, case_extra = ?
       ${reviewed ? ', reviewed_by = ?, reviewed_at = NOW()' : ''} WHERE id = ?`,
    [next.status, next.question, next.correct_answer, next.reference_sql, next.expect ? JSON.stringify(next.expect) : null, JSON.stringify(next.extra),
      ...(reviewed ? [req.user.id] : []), r.id]);
  res.json({ ok: true });
}));

export default {
  name: 'reports',
  order: 95,
  routes: router,
};
