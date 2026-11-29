// Team board (user request, 29 Nov 2026): a person pins one of their answers; everyone who may see that data
// finds it on the board and can ask the same question again. Needs migration 011.
//
//   GET    /api/modules/boards        pins this person may see, newest first
//   POST   /api/modules/boards        { messageId, note? }  pin one of my own answers
//   DELETE /api/modules/boards/:id    remove a pin (the person who pinned it, or an admin)
//
// The question and answer are copied into board_pins, so a pin outlives its chat. Who sees a pin follows the
// access rules: the viewer must be able to use the pin's database and every table its queries read. "Ask
// again" on the board sends the question as the viewer's own new question, so the fresh answer is worked out
// with the viewer's access, not the pinner's. This is the second place (after Admin > Questions) where one
// person's question is shown to others; here the person chooses it.
import { Router } from 'express';
import { appPool } from '../../appDb.js';
import { loadSchema } from '../../schema.js';
import { canUseDatabase, allowedTableSet } from '../../access.js';
import { tablesIn } from '../sql/index.js';
import { CLARIFY_PREFIX } from '../clarify/index.js';

const missing = (err) => err?.code === 'ER_NO_SUCH_TABLE';
const parse = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (missing(err)) return res.status(503).json({ error: 'The team board is not set up yet (migration 011)', unavailable: true });
    console.error('[boards]', err.message);
    res.status(500).json({ error: 'Something went wrong' });
  }
};

async function canSee(user, pin) {
  if (!(await canUseDatabase(user, pin.database_name))) return false;
  const tables = parse(pin.tables_used) || [];
  if (!tables.length) return true;
  let schema;
  try { schema = await loadSchema(pin.database_name); } catch { return false; }
  const allowed = await allowedTableSet(user, pin.database_name, schema.tables.map((t) => t.name));
  if (!allowed) return true;
  const ok = new Set([...allowed].map((t) => t.toLowerCase()));
  const known = new Set(schema.tables.map((t) => t.name.toLowerCase()));
  return tables.every((t) => !known.has(String(t).toLowerCase()) || ok.has(String(t).toLowerCase()));
}

const routes = Router();

routes.get('/', wrap(async (req, res) => {
  const [rows] = await appPool().query(
    `SELECT p.id, p.user_id, p.database_name, p.tables_used, p.question, p.answer, p.extras, p.note, p.created_at,
            u.name, u.email, u.team, u.picture_url
       FROM board_pins p JOIN users u ON u.id = p.user_id
      WHERE p.removed_at IS NULL ORDER BY p.created_at DESC LIMIT 200`);
  const pins = [];
  for (const p of rows) {
    if (!(await canSee(req.user, p))) continue;
    pins.push({
      id: Number(p.id), question: p.question, answer: p.answer, extras: parse(p.extras) || undefined, note: p.note || '', at: p.created_at,
      by: { name: p.name || String(p.email || '').split('@')[0], team: p.team || '', picture: p.picture_url || null },
      mine: Number(p.user_id) === req.user.id, canRemove: Number(p.user_id) === req.user.id || req.user.role === 'admin',
    });
  }
  res.json({ pins });
}));

routes.post('/', wrap(async (req, res) => {
  const messageId = String(req.body?.messageId || '');
  if (!messageId) return res.status(400).json({ error: 'messageId is required' });
  const [[msg]] = await appPool().query(
    `SELECT m.id, m.content, m.created_at, m.conversation_id, c.database_name
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = ? AND c.user_id = ? AND m.role = 'assistant' AND m.status = 'complete'`, [messageId, req.user.id]);
  if (!msg || !String(msg.content || '').trim()) return res.status(404).json({ error: 'No such answer' });
  if (msg.content.includes(CLARIFY_PREFIX)) return res.status(400).json({ error: 'This is a question from Prism, not an answer' });
  const [[q]] = await appPool().query(
    "SELECT content FROM messages WHERE conversation_id = ? AND role = 'user' AND created_at <= ? ORDER BY created_at DESC, id DESC LIMIT 1", [msg.conversation_id, msg.created_at]);
  if (!q?.content) return res.status(400).json({ error: 'The question for this answer was not found' });
  const [runs] = await appPool().query('SELECT sql_text FROM sql_runs WHERE message_id = ? AND error IS NULL', [messageId]);
  const tables = [...new Set(runs.flatMap((r) => tablesIn(r.sql_text)))];
  const [[extras]] = await appPool().query('SELECT extras FROM message_extras WHERE message_id = ?', [messageId]);
  const note = String(req.body?.note || '').replace(/\s+/g, ' ').trim().slice(0, 255) || null;
  // Pinning again after a removal brings the same row back.
  await appPool().query(
    `INSERT INTO board_pins (user_id, source_message_id, database_name, tables_used, question, answer, extras, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE removed_at = NULL, created_at = CURRENT_TIMESTAMP, note = VALUES(note), answer = VALUES(answer), extras = VALUES(extras)`,
    [req.user.id, messageId, msg.database_name, JSON.stringify(tables), q.content, msg.content, extras ? JSON.stringify(parse(extras.extras)) : null, note]);
  res.json({ ok: true });
}));

routes.delete('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[pin]] = await appPool().query('SELECT id, user_id FROM board_pins WHERE id = ? AND removed_at IS NULL', [id]);
  if (!pin) return res.status(404).json({ error: 'No such pin' });
  if (Number(pin.user_id) !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Only the person who pinned this, or an admin, can remove it' });
  await appPool().query('UPDATE board_pins SET removed_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
  res.json({ ok: true });
}));

export default { name: 'boards', order: 61, routes };
