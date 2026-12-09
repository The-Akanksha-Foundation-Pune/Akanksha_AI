// Group chats in the Chat panel (user request, 9 Dec 2026: "I should also see group chat here if I have
// created one"). A group here is the same group that answers and chats are shared with (groups module,
// migration 016); its messages need migration 017. Without either, everything in this file answers "no
// groups", so chat between two people keeps working as it was.
//
// Who is in a group's chat: the people in the group and the person who made it. Admins get no extra view.
// Someone added later reads the whole conversation; someone removed from the group, and everyone once the
// group is removed, reads none of it. Like the one-to-one chat, nothing here is sent to Claude, counted
// against credit, or shown on the Admin page.
import { appPool } from '../../appDb.js';

const missing = (err) => err?.code === 'ER_NO_SUCH_TABLE';
const nameOf = (r) => r.name || String(r.email || '').split('@')[0];
// "This person belongs to group g." Takes the person's id twice.
const MINE = '(g.created_by = ? OR EXISTS (SELECT 1 FROM user_group_members mb WHERE mb.group_id = g.id AND mb.user_id = ?))';

// Runs a read; when the tables are not there yet, answers `fallback` instead of failing the whole chat.
async function safe(fn, fallback) {
  try { return await fn(); } catch (err) { if (missing(err)) return fallback; throw err; }
}

// Unread messages per group, for the bubble's count and the new-message notice.
export const groupUnreadFor = (me) => safe(async () => {
  const [rows] = await appPool().query(
    `SELECT g.id, g.name, COUNT(*) AS count, MAX(m.id) AS last_id
       FROM user_groups g
       JOIN group_messages m ON m.group_id = g.id AND m.sender_id <> ?
       LEFT JOIN group_reads r ON r.group_id = g.id AND r.user_id = ?
      WHERE g.removed_at IS NULL AND ${MINE} AND m.id > COALESCE(r.last_read_id, 0)
      GROUP BY g.id, g.name`,
    [me, me, me, me],
  );
  if (!rows.length) return [];
  const [senders] = await appPool().query(
    'SELECT m.id, u.name, u.email FROM group_messages m JOIN users u ON u.id = m.sender_id WHERE m.id IN (?)', [rows.map((r) => r.last_id)]);
  const from = new Map(senders.map((s) => [Number(s.id), nameOf(s)]));
  return rows.map((r) => ({ id: Number(r.id), name: r.name, count: Number(r.count), lastId: Number(r.last_id), from: from.get(Number(r.last_id)) || '' }));
}, []);

// The person's groups for the chat list, each with its last message and unread count.
export const groupListFor = (me) => safe(async () => {
  const pool = appPool();
  const [groups] = await pool.query(
    `SELECT g.id, g.name,
            (SELECT COUNT(*) FROM user_group_members c WHERE c.group_id = g.id) AS members,
            (SELECT MAX(m.id) FROM group_messages m WHERE m.group_id = g.id) AS last_id
       FROM user_groups g
      WHERE g.removed_at IS NULL AND ${MINE}
      ORDER BY g.name`,
    [me, me],
  );
  if (!groups.length) return [];
  const lastIds = groups.map((g) => g.last_id).filter(Boolean);
  const [last] = lastIds.length
    ? await pool.query('SELECT m.id, m.sender_id, m.body, m.sent_at, u.name, u.email FROM group_messages m JOIN users u ON u.id = m.sender_id WHERE m.id IN (?)', [lastIds])
    : [[]];
  const lastById = new Map(last.map((m) => [Number(m.id), m]));
  const unread = new Map((await groupUnreadFor(me)).map((u) => [u.id, u.count]));
  return groups
    .map((g) => {
      const m = lastById.get(Number(g.last_id));
      return {
        id: Number(g.id), name: g.name, members: Number(g.members), unread: unread.get(Number(g.id)) || 0,
        last: m ? { id: Number(m.id), mine: Number(m.sender_id) === me, by: nameOf(m).split(' ')[0], body: String(m.body).slice(0, 120), at: m.sent_at } : null,
      };
    })
    // The group talked in most recently first, then by name.
    .sort((a, b) => (b.last?.id || 0) - (a.last?.id || 0) || a.name.localeCompare(b.name));
}, []);

// Adds the two group routes to the people module's router. The helpers come from index.js, which imports
// this file, so they are handed in instead of imported back.
export function addGroupRoutes(router, { wrap, HttpError, ONLINE, ONLINE_SECONDS, MAX_MESSAGE, PAGE }) {
  const notSetUp = () => new HttpError(503, 'Group chat is not set up yet (migration 017)');

  // The live group, if this person is in it. Anything else looks absent.
  async function groupOf(req) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'That is not a group');
    const me = req.user.id;
    const [[g]] = await appPool().query(`SELECT g.id, g.name FROM user_groups g WHERE g.id = ? AND g.removed_at IS NULL AND ${MINE}`, [id, me, me]);
    if (!g) throw new HttpError(404, 'No such group');
    return { id: Number(g.id), name: g.name };
  }

  const message = (r, me) => ({
    id: Number(r.id), mine: Number(r.sender_id) === me, body: r.body, at: r.sent_at,
    by: { id: Number(r.sender_id), name: nameOf(r), picture: r.picture_url || null },
  });
  const SELECT = `SELECT m.id, m.sender_id, m.body, m.sent_at, u.name, u.email, u.picture_url
                    FROM group_messages m JOIN users u ON u.id = m.sender_id WHERE m.group_id = ?`;

  // A group's conversation. Reading it moves this person's "read up to here" mark.
  //   (no query)    the newest messages
  //   ?after=<id>   only messages newer than that one (what the open chat polls)
  //   ?before=<id>  the page just older than that one (scrolling up)
  router.get('/group/:id', wrap(async (req, res) => {
    const me = req.user.id;
    const pool = appPool();
    let g;
    try { g = await groupOf(req); } catch (err) { if (missing(err)) throw notSetUp(); throw err; }
    const after = Number(req.query.after) || 0;
    const before = after ? 0 : Number(req.query.before) || 0;
    let rows, more;
    try {
      [rows] = after
        ? await pool.query(`${SELECT} AND m.id > ? ORDER BY m.id LIMIT ${PAGE}`, [g.id, after])
        : before
          ? await pool.query(`${SELECT} AND m.id < ? ORDER BY m.id DESC LIMIT ${PAGE + 1}`, [g.id, before])
          : await pool.query(`${SELECT} ORDER BY m.id DESC LIMIT ${PAGE + 1}`, [g.id]);
    } catch (err) { if (missing(err)) throw notSetUp(); throw err; }
    if (!after) {
      more = rows.length > PAGE; // one row more than a page was asked for, to learn whether older ones exist
      if (more) rows.pop();
      rows.reverse();
    }
    // Opening the chat, or a poll that brought something new, moves the mark; an empty poll writes nothing.
    if (!before && (!after || rows.length)) {
      const [[top]] = await pool.query('SELECT COALESCE(MAX(id), 0) AS id FROM group_messages WHERE group_id = ?', [g.id]);
      await pool.query(
        `INSERT INTO group_reads (group_id, user_id, last_read_id, read_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE last_read_id = GREATEST(last_read_id, VALUES(last_read_id)), read_at = VALUES(read_at)`,
        [g.id, me, Number(top.id) || 0]);
    }
    const [members] = await pool.query(
      `SELECT u.id, u.name, u.email, u.picture_url, COALESCE(${ONLINE}, 0) AS online
         FROM user_group_members mb JOIN users u ON u.id = mb.user_id LEFT JOIN user_presence p ON p.user_id = u.id
        WHERE mb.group_id = ? ORDER BY COALESCE(u.name, u.email), u.id`,
      [ONLINE_SECONDS, g.id]);
    res.json({
      them: {
        id: g.id, name: g.name, group: true, canMessage: true,
        members: members.map((u) => ({ id: Number(u.id), name: nameOf(u), picture: u.picture_url || null, online: !!Number(u.online), me: Number(u.id) === me })),
      },
      messages: rows.map((r) => message(r, me)),
      seen: 0, // "Seen" is for a conversation between two people
      ...(more === undefined ? {} : { more }),
    });
  }));

  router.post('/group/:id', wrap(async (req, res) => {
    const me = req.user.id;
    const body = String(req.body?.body ?? '').trim();
    if (!body) throw new HttpError(400, 'Write a message first');
    if (body.length > MAX_MESSAGE) throw new HttpError(400, `A message can be at most ${MAX_MESSAGE} characters`);
    try {
      const g = await groupOf(req);
      const [r] = await appPool().query('INSERT INTO group_messages (group_id, sender_id, body, sent_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))', [g.id, me, body]);
      const [[row]] = await appPool().query(`${SELECT} AND m.id = ?`, [g.id, r.insertId]);
      // What I wrote, I have read.
      await appPool().query(
        `INSERT INTO group_reads (group_id, user_id, last_read_id, read_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE last_read_id = GREATEST(last_read_id, VALUES(last_read_id)), read_at = VALUES(read_at)`,
        [g.id, me, Number(r.insertId)]);
      res.status(201).json({ message: message(row, me) });
    } catch (err) { if (missing(err)) throw notSetUp(); throw err; }
  }));
}
