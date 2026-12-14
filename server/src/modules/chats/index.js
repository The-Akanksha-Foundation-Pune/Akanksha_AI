// Chats module: conversations and messages live in the AI database, per user.
// Also: running summary per conversation (compaction) and reuse of an identical recent answer.
import { Router } from 'express';
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { appPool, appWrite, getNumberSetting } from '../../appDb.js';
import { CLARIFY_PREFIX } from '../clarify/index.js';

const client = new Anthropic();
const SUMMARY_PREFIX = 'Summary of the earlier part of this conversation:';

export async function ownConversation(userId, id) {
  if (!id) return null;
  const [[row]] = await appPool().query('SELECT * FROM conversations WHERE id = ? AND user_id = ?', [id, userId]);
  return row || null;
}

export async function createConversation(userId, database, title = 'New chat') {
  const id = crypto.randomUUID();
  await appPool().query('INSERT INTO conversations (id, user_id, title, database_name) VALUES (?, ?, ?, ?)', [id, userId, title, database]);
  return { id, user_id: userId, title, database_name: database };
}

export async function addMessage({ id, conversationId, role, content, status = 'complete', error = null }) {
  const mid = id || crypto.randomUUID();
  await appPool().query('INSERT INTO messages (id, conversation_id, role, content, status, error) VALUES (?, ?, ?, ?, ?, ?)', [mid, conversationId, role, content, status, error]);
  return mid;
}

export async function finishMessage(id, { content, status = 'complete', error = null }) {
  await appWrite('UPDATE messages SET content = ?, status = ?, error = ? WHERE id = ?', [content, status, error, id]);
}

export async function touchConversation(id, { title, model } = {}) {
  await appWrite('UPDATE conversations SET updated_at = NOW(), title = COALESCE(?, title), model = COALESCE(?, model) WHERE id = ?', [title || null, model || null, id]);
}

// Auto mode may move a chat to another database when a later question is about different data.
export async function setConversationDatabase(id, database) {
  await appWrite('UPDATE conversations SET database_name = ?, updated_at = NOW() WHERE id = ?', [database, id]);
}

// History for the model: the latest summary (if any) + every turn after it, capped to the last N turns.
// Long Markdown tables in earlier answers are cut down before they go back to the model: it only needs the shape.
const HISTORY_TABLE_ROWS = 12;
export function compactTables(text) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length > HISTORY_TABLE_ROWS + 6) {
      out.push(...run.slice(0, HISTORY_TABLE_ROWS), `[… ${run.length - HISTORY_TABLE_ROWS} more rows of this table were shown to the user]`);
    } else out.push(...run);
    run = [];
  };
  for (const line of String(text || '').split('\n')) {
    if (line.trimStart().startsWith('|')) run.push(line);
    else { flush(); out.push(line); }
  }
  flush();
  return out.join('\n');
}

export async function buildHistory(conversationId, historyTurns) {
  const [rows] = await appPool().query(
    "SELECT id, role, content, status, created_at FROM messages WHERE conversation_id = ? AND status IN ('complete','streaming') ORDER BY created_at, id",
    [conversationId],
  );
  let summary = null;
  let turns = [];
  for (const m of rows) {
    if (m.role === 'system') { summary = m.content; turns = []; continue; }
    if (m.role === 'assistant' && m.status !== 'complete') continue;
    turns.push({ role: m.role, content: m.role === 'assistant' ? compactTables(m.content) : m.content });
  }
  // drop a trailing empty assistant placeholder and keep the last N pairs
  while (turns.length && turns[turns.length - 1].role === 'assistant' && !turns[turns.length - 1].content) turns.pop();
  turns = turns.slice(-(historyTurns * 2));
  if (turns[0]?.role !== 'user') turns.shift();
  return { summary, turns, totalTurns: rows.filter((m) => m.role !== 'system').length };
}

// After an answer: if the un-summarised part is long, fold the older half into a summary row (Haiku, cheap).
export async function maybeCompact(conversationId, historyTurns) {
  try {
    const [rows] = await appPool().query(
      "SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? AND status = 'complete' ORDER BY created_at, id",
      [conversationId],
    );
    let lastSummary = -1;
    rows.forEach((m, i) => { if (m.role === 'system') lastSummary = i; });
    const since = rows.slice(lastSummary + 1);
    if (since.length <= historyTurns * 2 + 4) return false;
    const keep = historyTurns * 2;
    const older = since.slice(0, since.length - keep);
    const prior = lastSummary >= 0 ? rows[lastSummary].content.replace(SUMMARY_PREFIX, '').trim() : '';
    const transcript = older.map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 2000)}`).join('\n\n');
    const r = await client.messages.create({
      model: 'claude-haiku-5-5',
      max_tokens: 600,
      system: 'Summarise this data-analysis conversation for the assistant that will continue it. Keep: the questions asked, the definitions and filters agreed, the key numbers found with their table or query, and anything the user asked to remember. Plain prose, under 250 words, no preamble.',
      messages: [{ role: 'user', content: (prior ? `Earlier summary:\n${prior}\n\nNew part:\n` : '') + transcript }],
    });
    const text = r.content.find((b) => b.type === 'text')?.text?.trim();
    if (!text) return false;
    // the summary row must sort after the messages it covers and before the kept ones
    const at = older[older.length - 1].created_at;
    await appPool().query('INSERT INTO messages (id, conversation_id, role, content, status, created_at) VALUES (?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL 1 MICROSECOND))',
      [crypto.randomUUID(), conversationId, 'system', `${SUMMARY_PREFIX}\n${text}`, 'complete', at]);
    return true;
  } catch (err) {
    console.warn('compaction skipped:', err.message);
    return false;
  }
}

// An identical question by the same person on the same database, answered recently and not thumbed down.
// The answer must be the direct reply to that question: an assistant row after it with no other question in
// between. (Until 25 Nov 2026 this took the latest answer in the same chat, so a question followed by other
// questions got the last one's answer back.) `notBefore` leaves out answers written before the rules file last
// changed, so a corrected rule is not hidden behind an old answer.
// Only an answer the model wrote is reused, never a reused copy (11 Dec 2026). A copy is a new row stamped when
// it was made, so before this, asking the same thing in a new chat every day reused the last copy, started a
// fresh window each time and kept showing the first day's figures, dated the day before. A copy has no model
// calls in api_requests, so that test leaves out every copy, old ones too; the hours window, the rules cut-off
// and the date shown under the reused answer are then the original's.
// A thumbs down counts against the answer's text, not one row (11 Dec 2026): before, a thumbs down on a copy
// left the original reusable (and one on the original left earlier copies), so the person could be shown the
// answer they had just marked wrong.
// Also since 11 Dec 2026 (found when the changes above were reviewed):
//  - the database is the one the answer was worked out on (api_requests.database_name), not the chat's database
//    now: Auto mode moves a chat to other records, and its first answer was then reused for those;
//  - only the answer to a chat's first question (no question or answer before it in its chat): reuse happens only
//    for a new chat's first question, and a follow-up's answer leans on the turns before it ("and by grade?"; one
//    copied into a new chat began "I also need to correct my earlier replies");
//  - not from before that database's table scope last changed (the scope.<db> row, or scope_changed.<db>, which
//    the admin scope route writes on every save): it was answered with other tables in view;
//  - not an answer someone reported as wrong (answer_reports, migration 018: a thumbs down, an admin's "Mark as
//    wrong" or the nightly review), matched on its text like a thumbs down, unless the report was dismissed;
//  - not a "Prism cannot answer this for you" reply from the new-chat tool (extras.noAccess): it depends on the
//    person's access, which the reply itself tells them how to get.
// All of this rests on the usage module writing an api_requests row for every model call of an answer.
let reportsTable = true; // false once answer_reports is found missing (migration 018 not applied)
export async function findRecentAnswer(userId, database, question, hours, notBefore = null) {
  if (!hours) return null;
  const query = () => appPool().query(
    `SELECT a.id, a.content, a.created_at
       FROM messages u
       JOIN conversations c ON c.id = u.conversation_id
       JOIN messages a ON a.conversation_id = u.conversation_id AND a.role = 'assistant' AND a.status = 'complete' AND a.created_at >= u.created_at
       LEFT JOIN message_extras e ON e.message_id = a.id
      WHERE c.user_id = ? AND u.role = 'user' AND LOWER(TRIM(u.content)) = LOWER(TRIM(?))
        AND a.created_at >= NOW() - INTERVAL ? HOUR AND a.created_at >= ?
        AND EXISTS (SELECT 1 FROM api_requests r WHERE r.message_id = a.id AND r.database_name = ?) -- written by the model, on this database
        AND NOT EXISTS (SELECT 1 FROM api_requests t WHERE t.message_id = a.id AND t.stop_reason = 'max_tokens') -- cut off mid-answer
        AND NOT EXISTS (SELECT 1 FROM messages p
                         WHERE p.conversation_id = u.conversation_id AND p.role IN ('user', 'assistant') AND p.id <> u.id
                           AND p.created_at < u.created_at) -- the chat's first question
        AND a.created_at >= COALESCE((SELECT MAX(s.updated_at) FROM app_settings s
                                       WHERE s.setting_key IN (CONCAT('scope.', ?), CONCAT('scope_changed.', ?))), '1970-01-01') -- after the last scope change
        AND NOT EXISTS (SELECT 1 FROM feedback f JOIN messages m2 ON m2.id = f.message_id
                         WHERE f.rating = -1 AND m2.role = 'assistant' AND m2.content = a.content) -- thumbed down, here or on a copy
        ${reportsTable ? `AND NOT EXISTS (SELECT 1 FROM answer_reports ar
                         WHERE ar.status <> 'dismissed' AND ar.answer = a.content COLLATE utf8mb4_unicode_ci) -- reported as wrong
                         -- (answer_reports, migration 018, is unicode_ci and messages is 0900_ai_ci: without the COLLATE
                         -- MySQL refuses the comparison and reuse stops working for everyone)` : ''}
        AND (e.extras IS NULL OR (JSON_EXTRACT(e.extras, '$.newChat') IS NULL -- a "ask in a new chat" reply is not an answer to reuse
                                  AND JSON_EXTRACT(e.extras, '$.noAccess') IS NULL)) -- nor "Prism cannot answer this for you"
        AND NOT EXISTS (SELECT 1 FROM messages x
                         WHERE x.conversation_id = u.conversation_id AND x.role = 'user' AND x.id <> u.id
                           AND x.created_at >= u.created_at AND x.created_at <= a.created_at)
      ORDER BY a.created_at DESC LIMIT 1`,
    [userId, question, hours, notBefore || new Date(0), database, database, database],
  );
  let rows;
  try {
    [rows] = await query();
  } catch (err) {
    if (!reportsTable || err.code !== 'ER_NO_SUCH_TABLE' || !/answer_reports/.test(err.message)) throw err;
    reportsTable = false; // without migration 018 there are no reports to check; without this every reuse would fail
    [rows] = await query();
  }
  const hit = rows[0];
  return hit && hit.content?.trim() ? hit : null;
}

const router = Router();

router.get('/', async (req, res) => {
  try {
    const [rows] = await appPool().query(
      `SELECT c.id, c.title, c.database_name, c.model, c.updated_at, c.created_at,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.role <> 'system') AS message_count,
              lm.id AS last_message_id, lm.role AS last_role,
              (lm.role = 'assistant' AND LOCATE(?, lm.content) > 0) AS needs_input
         FROM conversations c
         LEFT JOIN messages lm ON lm.id = (
           SELECT m.id FROM messages m
            WHERE m.conversation_id = c.id AND m.role <> 'system'
            ORDER BY m.created_at DESC, m.id DESC
            LIMIT 1
         )
        WHERE c.user_id = ? AND c.is_archived = 0
        ORDER BY c.updated_at DESC LIMIT 300`, [CLARIFY_PREFIX, req.user.id]);
    res.json({ conversations: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', async (req, res) => {
  try {
    const database = String(req.body?.database || '');
    if (!database) return res.status(400).json({ error: 'database is required' });
    const named = String(req.body?.title || '').trim().slice(0, 255);
    res.json({ conversation: await createConversation(req.user.id, database, named && named !== 'New chat' ? named : 'New chat') });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/:id', async (req, res) => {
  try {
    const conv = await ownConversation(req.user.id, req.params.id);
    if (!conv) return res.status(404).json({ error: 'No such chat' });
    const [msgs] = await appPool().query("SELECT id, role, content, status, error, created_at FROM messages WHERE conversation_id = ? AND role <> 'system' ORDER BY created_at, id", [conv.id]);
    const ids = msgs.map((m) => m.id);
    let runs = [], fb = [], reqs = [], extras = [], pins = [];
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      [runs] = await appPool().query(`SELECT id, message_id, sql_text, row_count, truncated, duration_ms, error FROM sql_runs WHERE message_id IN (${ph}) ORDER BY id`, ids);
      [fb] = await appPool().query(`SELECT message_id, rating FROM feedback WHERE message_id IN (${ph})`, ids);
      [reqs] = await appPool().query(`SELECT message_id, SUBSTRING_INDEX(GROUP_CONCAT(model ORDER BY id DESC), ',', 1) AS model, SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(effort,'') ORDER BY id DESC), ',', 1) AS effort, SUM(cost_usd) AS cost_usd, SUM(latency_ms) AS latency_ms, COUNT(*) AS rounds FROM api_requests WHERE message_id IN (${ph}) GROUP BY message_id`, ids);
      // migration 011; before it is applied these two simply stay empty
      [extras] = await appPool().query(`SELECT message_id, extras FROM message_extras WHERE message_id IN (${ph})`, ids).catch(() => [[]]);
      // migration 016 adds who a pin is for; before it, every pin is for everyone
      [pins] = await appPool().query(
        `SELECT p.id, p.source_message_id, p.audience, g.name AS group_name FROM board_pins p LEFT JOIN user_groups g ON g.id = p.group_id AND g.removed_at IS NULL
          WHERE p.removed_at IS NULL AND p.source_message_id IN (${ph})`, ids)
        .catch(() => appPool().query(`SELECT id, source_message_id FROM board_pins WHERE removed_at IS NULL AND source_message_id IN (${ph})`, ids))
        .catch(() => [[]]);
    }
    const parse = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
    const extrasMap = Object.fromEntries(extras.map((e) => [e.message_id, parse(e.extras)]));
    const pinned = new Map(pins.map((p) => [p.source_message_id, { id: Number(p.id), to: p.audience === 'group' ? (p.group_name || 'A removed group') : 'Everyone' }]));
    const fbMap = Object.fromEntries(fb.map((f) => [f.message_id, f.rating]));
    const metaMap = Object.fromEntries(reqs.map((r) => [r.message_id, { model: r.model, effort: r.effort || null, costUsd: Number(r.cost_usd) || 0, latencyMs: Number(r.latency_ms) || 0, rounds: Number(r.rounds) || 0 }]));
    const messages = msgs.map((m) => ({
      id: m.id, role: m.role, content: m.content, error: m.error || undefined,
      pending: false, feedback: fbMap[m.id] || 0, meta: metaMap[m.id] || null, createdAt: m.created_at,
      extras: extrasMap[m.id] || undefined, pinned: pinned.has(m.id) || undefined, pinId: pinned.get(m.id)?.id, pinnedTo: pinned.get(m.id)?.to,
      steps: runs.filter((r) => r.message_id === m.id).map((r) => ({ id: `run-${r.id}`, module: 'sql', tool: 'run_sql', status: r.error ? 'error' : 'done', error: r.error || undefined, ui: { sql: r.sql_text, rowCount: r.row_count, truncated: !!r.truncated, durationMs: r.duration_ms } })),
    }));
    res.json({ conversation: { id: conv.id, title: conv.title, database: conv.database_name, model: conv.model }, messages });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/title', async (req, res) => {
  try {
    const conv = await ownConversation(req.user.id, req.params.id);
    if (!conv) return res.status(404).json({ error: 'No such chat' });
    const title = String(req.body?.title || '').trim().slice(0, 255);
    if (!title) return res.status(400).json({ error: 'Give the chat a name' });
    await appPool().query('UPDATE conversations SET title = ? WHERE id = ? AND user_id = ?', [title, conv.id, req.user.id]);
    res.json({ ok: true, title });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/:id', async (req, res) => {
  const conv = await ownConversation(req.user.id, req.params.id);
  if (!conv) return res.status(404).json({ error: 'No such chat' });
  await appPool().query('DELETE FROM conversations WHERE id = ?', [conv.id]); // messages cascade
  res.json({ ok: true });
});

export default { name: 'chats', order: 30, routes: router };
