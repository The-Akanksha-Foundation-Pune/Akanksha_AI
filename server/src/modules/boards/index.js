// Team board (user request, 29 Nov 2026): a person pins one of their answers; everyone who may see that data
// finds it on the board and can ask the same question again. Needs migration 011.
//
// Audiences and whole chats (user request, 9 Dec 2026; migration 016): a pin goes to everyone or to one group
// (groups module), and a whole chat can be shared the same way, read-only.
//
//   GET    /api/modules/boards              pins this person may see, newest first, and their groups
//   POST   /api/modules/boards              { messageId, note?, audience?, groupId? }  pin one of my own answers
//   DELETE /api/modules/boards/:id          remove a pin (the person who pinned it, or an admin)
//   GET    /api/modules/boards/chats        shared chats this person may open
//   GET    /api/modules/boards/chats/for/:conversationId   is my chat shared, and with whom
//   GET    /api/modules/boards/chats/:id    the shared chat, read-only
//   POST   /api/modules/boards/chats        { conversationId, audience?, groupId? }  share one of my chats
//   DELETE /api/modules/boards/chats/:id    stop sharing (the owner, or an admin)
//
// The question and answer are copied into board_pins, so a pin outlives its chat. A shared chat is not copied:
// the viewer reads the live messages. Who sees what has two locks. The audience decides who can find it: a
// group pin or share is returned only to that group's members and the person who shared it. The access rules
// then decide what they may read: the viewer must be able to use the database and every table the queries
// read, per pin and per answer of a shared chat. Sharing never widens anyone's access. "Ask again" on the
// board sends the question as the viewer's own new question, so the fresh answer is worked out with the
// viewer's access, not the pinner's. This is the second place (after Admin > Questions) where one person's
// question is shown to others; here the person chooses it.
import { Router } from 'express';
import { appPool } from '../../appDb.js';
import { loadSchema } from '../../schema.js';
import { canUseDatabase, allowedTableSet } from '../../access.js';
import { financeProjects } from '../../financeAccess.js';
import { tablesIn } from '../sql/index.js';
import { CLARIFY_PREFIX } from '../clarify/index.js';
import { memberGroupIds, canShareWith } from '../groups/index.js';

const missing = (err) => err?.code === 'ER_NO_SUCH_TABLE';
// board_pins exists (011) but has no audience column yet: migration 016 is not applied.
const noAudience = (err) => err?.code === 'ER_BAD_FIELD_ERROR';
const parse = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const nameOf = (r) => r.name || String(r.email || '').split('@')[0];
const NEEDS_016 = 'Sharing with a group, and sharing a chat, need migration 016';
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (missing(err)) return res.status(503).json({ error: 'The team board is not set up yet (migrations 011 and 016)', unavailable: true });
    if (noAudience(err)) return res.status(503).json({ error: NEEDS_016, unavailable: true });
    console.error('[boards]', err.message);
    res.status(500).json({ error: 'Something went wrong' });
  }
};

async function canSee(user, pin) {
  if (!(await canUseDatabase(user, pin.database_name))) return false;
  // Someone limited to some projects' finances cannot tell which projects a pinned figure covers: not shown.
  if (await financeProjects(user, pin.database_name)) return false;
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

// What the request asks for: everyone, or one group the person may share with.
async function audienceOf(req) {
  if (String(req.body?.audience || 'all') !== 'group') return { audience: 'all', groupId: null };
  const groupId = Number(req.body?.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) return { error: 'Pick a group' };
  if (!(await canShareWith(req.user, groupId))) return { error: 'You can only share with a group you belong to' };
  return { audience: 'group', groupId };
}

// May this person find a row shared with (audience, group_id)? The live group is joined in as group_name.
const inAudience = (row, userId, myGroups) =>
  Number(row.owner) === userId || row.audience !== 'group' || (row.group_name != null && myGroups.has(Number(row.group_id)));
const audienceLabel = (row) => (row.audience === 'group' ? { kind: 'group', id: Number(row.group_id), name: row.group_name || 'A removed group' } : { kind: 'all' });

const routes = Router();

routes.get('/', wrap(async (req, res) => {
  const me = req.user.id;
  let rows; let groupsOn = true;
  try {
    [rows] = await appPool().query(
      `SELECT p.id, p.user_id AS owner, p.database_name, p.tables_used, p.question, p.answer, p.extras, p.note, p.created_at,
              p.audience, p.group_id, g.name AS group_name, u.name, u.email, u.team, u.picture_url
         FROM board_pins p JOIN users u ON u.id = p.user_id
         LEFT JOIN user_groups g ON g.id = p.group_id AND g.removed_at IS NULL
        WHERE p.removed_at IS NULL ORDER BY p.created_at DESC LIMIT 300`);
  } catch (err) {
    if (!noAudience(err) && !missing(err)) throw err;
    groupsOn = false; // before migration 016 every pin is for everyone
    [rows] = await appPool().query(
      `SELECT p.id, p.user_id AS owner, p.database_name, p.tables_used, p.question, p.answer, p.extras, p.note, p.created_at,
              'all' AS audience, NULL AS group_id, NULL AS group_name, u.name, u.email, u.team, u.picture_url
         FROM board_pins p JOIN users u ON u.id = p.user_id
        WHERE p.removed_at IS NULL ORDER BY p.created_at DESC LIMIT 300`);
  }
  const mine = groupsOn ? await memberGroupIds(me) : [];
  const myGroups = new Set(mine);
  const pins = [];
  for (const p of rows) {
    if (!inAudience(p, me, myGroups)) continue;
    if (!(await canSee(req.user, p))) continue;
    pins.push({
      id: Number(p.id), question: p.question, answer: p.answer, extras: parse(p.extras) || undefined, note: p.note || '', at: p.created_at,
      by: { name: nameOf(p), team: p.team || '', picture: p.picture_url || null }, audience: audienceLabel(p),
      mine: Number(p.owner) === me, canRemove: Number(p.owner) === me || req.user.role === 'admin',
    });
  }
  let groups = [];
  if (mine.length) {
    const [g] = await appPool().query('SELECT id, name FROM user_groups WHERE id IN (?) ORDER BY name', [mine]);
    groups = g.map((x) => ({ id: Number(x.id), name: x.name }));
  }
  res.json({ pins, groups, groupsOn });
}));

routes.post('/', wrap(async (req, res) => {
  const messageId = String(req.body?.messageId || '');
  if (!messageId) return res.status(400).json({ error: 'messageId is required' });
  const to = await audienceOf(req);
  if (to.error) return res.status(400).json({ error: to.error });
  const [[msg]] = await appPool().query(
    `SELECT m.id, m.content, m.created_at, m.conversation_id, c.database_name
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = ? AND c.user_id = ? AND m.role = 'assistant' AND m.status = 'complete'`, [messageId, req.user.id]);
  if (!msg || !String(msg.content || '').trim()) return res.status(404).json({ error: 'No such answer' });
  if (msg.content.includes(CLARIFY_PREFIX)) return res.status(400).json({ error: 'This is a question from Prism, not an answer' });
  // The question is the latest thing the person asked before this answer. Their reply to Prism's clarifying
  // dialog ("Question: answer" lines) is not it: step back over each clarifying turn to the question that
  // started it. (Until 9 Dec 2026 the reply itself was stored as the pin's question, and "Ask again" sent it.)
  const [prior] = await appPool().query(
    "SELECT role, content FROM messages WHERE conversation_id = ? AND role IN ('user','assistant') AND created_at <= ? AND id <> ? ORDER BY created_at DESC, id DESC LIMIT 12",
    [msg.conversation_id, msg.created_at, messageId]);
  let qi = prior.findIndex((m) => m.role === 'user');
  while (qi >= 0 && prior[qi + 1]?.role === 'assistant' && String(prior[qi + 1].content || '').includes(CLARIFY_PREFIX)) {
    const earlier = prior.findIndex((m, i) => i > qi + 1 && m.role === 'user');
    if (earlier < 0) break;
    qi = earlier;
  }
  const q = qi >= 0 ? prior[qi] : null;
  if (!q?.content) return res.status(400).json({ error: 'The question for this answer was not found' });
  const [runs] = await appPool().query('SELECT sql_text FROM sql_runs WHERE message_id = ? AND error IS NULL', [messageId]);
  const tables = [...new Set(runs.flatMap((r) => tablesIn(r.sql_text)))];
  const [[extras]] = await appPool().query('SELECT extras FROM message_extras WHERE message_id = ?', [messageId]);
  const note = String(req.body?.note || '').replace(/\s+/g, ' ').trim().slice(0, 255) || null;
  const base = [req.user.id, messageId, msg.database_name, JSON.stringify(tables), q.content, msg.content, extras ? JSON.stringify(parse(extras.extras)) : null, note];
  // Pinning again after a removal brings the same row back; pinning again with another audience moves it.
  try {
    await appPool().query(
      `INSERT INTO board_pins (user_id, source_message_id, database_name, tables_used, question, answer, extras, note, audience, group_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE removed_at = NULL, created_at = CURRENT_TIMESTAMP, note = VALUES(note), question = VALUES(question), answer = VALUES(answer),
                               extras = VALUES(extras), audience = VALUES(audience), group_id = VALUES(group_id)`,
      [...base, to.audience, to.groupId]);
  } catch (err) {
    if (!noAudience(err)) throw err;
    if (to.audience === 'group') return res.status(503).json({ error: NEEDS_016, unavailable: true });
    await appPool().query(
      `INSERT INTO board_pins (user_id, source_message_id, database_name, tables_used, question, answer, extras, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE removed_at = NULL, created_at = CURRENT_TIMESTAMP, note = VALUES(note), answer = VALUES(answer), extras = VALUES(extras)`, base);
  }
  const [[pin]] = await appPool().query('SELECT id FROM board_pins WHERE source_message_id = ?', [messageId]);
  let name = 'Everyone';
  if (to.audience === 'group') { const [[g]] = await appPool().query('SELECT name FROM user_groups WHERE id = ?', [to.groupId]); name = g?.name || 'Group'; }
  res.json({ ok: true, id: Number(pin?.id) || null, pinnedTo: name });
}));

// ---------- Whole chats ----------

const SHARED_SELECT = `SELECT s.id, s.conversation_id, s.owner_id AS owner, s.audience, s.group_id, s.shared_at, g.name AS group_name,
                              c.title, c.database_name, u.name, u.email, u.team, u.picture_url
                         FROM shared_chats s
                         JOIN conversations c ON c.id = s.conversation_id
                         JOIN users u ON u.id = s.owner_id
                         LEFT JOIN user_groups g ON g.id = s.group_id AND g.removed_at IS NULL
                        WHERE s.removed_at IS NULL`;

const sharedCard = (s, me, role) => ({
  id: Number(s.id), title: s.title || 'Chat', at: s.shared_at, audience: audienceLabel(s),
  by: { name: nameOf(s), team: s.team || '', picture: s.picture_url || null },
  mine: Number(s.owner) === me, canRemove: Number(s.owner) === me || role === 'admin',
});

routes.get('/chats', wrap(async (req, res) => {
  const me = req.user.id;
  const myGroups = new Set(await memberGroupIds(me));
  const [rows] = await appPool().query(`${SHARED_SELECT} ORDER BY s.shared_at DESC LIMIT 200`);
  const chats = [];
  for (const s of rows) {
    if (!inAudience(s, me, myGroups)) continue;
    if (Number(s.owner) !== me && !(await canUseDatabase(req.user, s.database_name))) continue;
    chats.push(sharedCard(s, me, req.user.role));
  }
  res.json({ chats });
}));

// Whether one of my own chats is shared; the chat header asks this to label its Share button.
routes.get('/chats/for/:conversationId', wrap(async (req, res) => {
  const [[s]] = await appPool().query(`${SHARED_SELECT} AND s.conversation_id = ? AND s.owner_id = ? ORDER BY s.id DESC LIMIT 1`, [String(req.params.conversationId), req.user.id]);
  res.json({ shared: s ? { id: Number(s.id), audience: audienceLabel(s) } : null });
}));

routes.get('/chats/:id', wrap(async (req, res) => {
  const me = req.user.id;
  const [[s]] = await appPool().query(`${SHARED_SELECT} AND s.id = ?`, [Number(req.params.id)]);
  const myGroups = new Set(await memberGroupIds(me));
  // Not shared with this person looks the same as not existing.
  if (!s || !inAudience(s, me, myGroups)) return res.status(404).json({ error: 'No such shared chat' });
  const [msgs] = await appPool().query(
    "SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? AND role <> 'system' AND status = 'complete' ORDER BY created_at, id", [s.conversation_id]);
  const ids = msgs.map((m) => m.id);
  let runs = [], extras = [];
  if (ids.length) {
    [runs] = await appPool().query('SELECT message_id, database_name, sql_text FROM sql_runs WHERE error IS NULL AND message_id IN (?)', [ids]);
    [extras] = await appPool().query('SELECT message_id, extras FROM message_extras WHERE message_id IN (?)', [ids]);
  }
  const extrasOf = new Map(extras.map((e) => [e.message_id, parse(e.extras)]));
  // Each answer is checked on its own: the database its queries ran on (a chat in Auto can move between
  // databases) and every table they read. The owner reads their own chat whole.
  const visible = new Map();
  for (const m of msgs) {
    if (m.role !== 'assistant') continue;
    if (Number(s.owner) === me) { visible.set(m.id, true); continue; }
    const mine = runs.filter((r) => r.message_id === m.id);
    const byDb = new Map();
    for (const r of mine) { if (!byDb.has(r.database_name)) byDb.set(r.database_name, new Set()); for (const t of tablesIn(r.sql_text)) byDb.get(r.database_name).add(t); }
    if (!byDb.size) byDb.set(s.database_name, new Set());
    let ok = true;
    for (const [db, tables] of byDb) { if (!(await canSee(req.user, { database_name: db, tables_used: [...tables] }))) { ok = false; break; } }
    visible.set(m.id, ok);
  }
  const out = [];
  let hidden = 0;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'assistant') {
      if (String(m.content || '').includes(CLARIFY_PREFIX)) continue; // Prism's own clarifying questions are not part of the record
      if (!String(m.content || '').trim()) continue;
      if (!visible.get(m.id)) { hidden++; out.push({ id: m.id, role: 'assistant', hidden: true, at: m.created_at }); continue; }
      out.push({ id: m.id, role: 'assistant', content: m.content, at: m.created_at, extras: extrasOf.get(m.id) || undefined });
    } else {
      // A question is hidden with its answer: the next answer after it decides.
      const next = msgs.slice(i + 1).find((x) => x.role === 'assistant');
      if (next && visible.get(next.id) === false) continue;
      // A reply to Prism's clarifying dialog is the person's choices, not a question to ask again.
      const before = msgs[i - 1];
      const choice = before?.role === 'assistant' && String(before.content || '').includes(CLARIFY_PREFIX);
      out.push({ id: m.id, role: 'user', content: m.content, at: m.created_at, choice: choice || undefined });
    }
  }
  res.json({ chat: sharedCard(s, me, req.user.role), messages: out, hidden });
}));

routes.post('/chats', wrap(async (req, res) => {
  const conversationId = String(req.body?.conversationId || '');
  if (!conversationId) return res.status(400).json({ error: 'conversationId is required' });
  const to = await audienceOf(req);
  if (to.error) return res.status(400).json({ error: to.error });
  const [[conv]] = await appPool().query('SELECT id FROM conversations WHERE id = ? AND user_id = ?', [conversationId, req.user.id]);
  if (!conv) return res.status(404).json({ error: 'No such chat' });
  const [[has]] = await appPool().query("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND role = 'assistant' AND status = 'complete'", [conversationId]);
  if (!Number(has?.n)) return res.status(400).json({ error: 'There is nothing to share in this chat yet' });
  // One live share per chat: sharing again changes who it is shared with.
  const [[live]] = await appPool().query('SELECT id FROM shared_chats WHERE conversation_id = ? AND removed_at IS NULL ORDER BY id DESC LIMIT 1', [conversationId]);
  let id;
  if (live) {
    id = Number(live.id);
    await appPool().query('UPDATE shared_chats SET audience = ?, group_id = ?, shared_at = UTC_TIMESTAMP() WHERE id = ?', [to.audience, to.groupId, id]);
  } else {
    const [r] = await appPool().query('INSERT INTO shared_chats (conversation_id, owner_id, audience, group_id, shared_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())', [conversationId, req.user.id, to.audience, to.groupId]);
    id = Number(r.insertId);
  }
  const [[s]] = await appPool().query(`${SHARED_SELECT} AND s.id = ?`, [id]);
  res.json({ ok: true, shared: { id, audience: audienceLabel(s) } });
}));

routes.delete('/chats/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[s]] = await appPool().query('SELECT id, owner_id FROM shared_chats WHERE id = ? AND removed_at IS NULL', [id]);
  if (!s) return res.status(404).json({ error: 'No such shared chat' });
  if (Number(s.owner_id) !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Only the person who shared this chat, or an admin, can stop sharing it' });
  await appPool().query('UPDATE shared_chats SET removed_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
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
