// Groups of colleagues (user request, 9 Dec 2026): a named set of people that an answer or a whole chat can be
// shared with (boards module), instead of with everyone. Needs migration 016.
//
//   GET    /api/modules/groups                      my groups (member or creator; admins see every group)
//   POST   /api/modules/groups                      { name, memberIds? }  make one; the creator is a member
//   POST   /api/modules/groups/:id/name             { name }  rename
//   POST   /api/modules/groups/:id/members          { userId }  add a colleague who has access
//   DELETE /api/modules/groups/:id/members/:userId  remove a member; a member may remove themselves (leave)
//   DELETE /api/modules/groups/:id                  remove the group (its pins and shared chats stop showing)
//
// The creator and admins manage a group. Nothing here is sent to Claude or charged. A group changes who can
// find a shared answer or chat, never what they may see of the data: the access rules still apply on top.
import { Router } from 'express';
import { appPool } from '../../appDb.js';

const MAX_NAME = 80;
const missing = (err) => err?.code === 'ER_NO_SUCH_TABLE';
const nameOf = (r) => r.name || String(r.email || '').split('@')[0];

class HttpError extends Error { constructor(status, text) { super(text); this.status = status; } }
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (missing(err)) return res.status(503).json({ error: 'Groups are not set up yet (migration 016)', unavailable: true });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('[groups]', err.message);
    res.status(500).json({ error: 'Something went wrong' });
  }
};

// Ids of the live groups this person belongs to (or created). Used by the boards module to decide who sees
// a group pin or a group share. Answers [] when migration 016 is not applied.
export async function memberGroupIds(userId) {
  try {
    const [rows] = await appPool().query(
      `SELECT g.id FROM user_groups g
        WHERE g.removed_at IS NULL AND (g.created_by = ? OR EXISTS (SELECT 1 FROM user_group_members m WHERE m.group_id = g.id AND m.user_id = ?))`,
      [userId, userId]);
    return rows.map((r) => Number(r.id));
  } catch (err) { if (missing(err)) return []; throw err; }
}

// The live group, or a 404. `manage` also needs the creator or an admin.
export async function loadGroup(user, id, { manage = false } = {}) {
  const gid = Number(id);
  if (!Number.isInteger(gid) || gid <= 0) throw new HttpError(400, 'That is not a group');
  const [[g]] = await appPool().query('SELECT id, name, created_by, created_at FROM user_groups WHERE id = ? AND removed_at IS NULL', [gid]);
  if (!g) throw new HttpError(404, 'No such group');
  const mine = Number(g.created_by) === user.id;
  if (manage && !mine && user.role !== 'admin') throw new HttpError(403, 'Only the person who made this group, or an admin, can change it');
  return { ...g, id: Number(g.id), mine };
}

// Can this person share with the group: a member, its creator, or an admin.
export async function canShareWith(user, groupId) {
  if (user.role === 'admin') { try { await loadGroup(user, groupId); return true; } catch { return false; } }
  return (await memberGroupIds(user.id)).includes(Number(groupId));
}

async function membersOf(groupIds) {
  if (!groupIds.length) return new Map();
  const [rows] = await appPool().query(
    `SELECT m.group_id, u.id, u.name, u.email, u.picture_url, u.team, u.is_active
       FROM user_group_members m JOIN users u ON u.id = m.user_id
      WHERE m.group_id IN (?) ORDER BY COALESCE(u.name, u.email)`, [groupIds]);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(Number(r.group_id))) map.set(Number(r.group_id), []);
    map.get(Number(r.group_id)).push({ id: Number(r.id), name: nameOf(r), picture: r.picture_url || null, team: r.team || null, active: !!Number(r.is_active) });
  }
  return map;
}

const cleanName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

const router = Router();

router.get('/', wrap(async (req, res) => {
  const me = req.user.id;
  const [rows] = req.user.role === 'admin'
    ? await appPool().query('SELECT g.id, g.name, g.created_by, g.created_at, u.name AS by_name, u.email AS by_email FROM user_groups g JOIN users u ON u.id = g.created_by WHERE g.removed_at IS NULL ORDER BY g.name')
    : await appPool().query(
      `SELECT g.id, g.name, g.created_by, g.created_at, u.name AS by_name, u.email AS by_email
         FROM user_groups g JOIN users u ON u.id = g.created_by
        WHERE g.removed_at IS NULL AND (g.created_by = ? OR EXISTS (SELECT 1 FROM user_group_members m WHERE m.group_id = g.id AND m.user_id = ?))
        ORDER BY g.name`, [me, me]);
  const members = await membersOf(rows.map((r) => Number(r.id)));
  res.json({
    groups: rows.map((g) => {
      const list = members.get(Number(g.id)) || [];
      const mine = Number(g.created_by) === me;
      return {
        id: Number(g.id), name: g.name, createdAt: g.created_at, by: nameOf({ name: g.by_name, email: g.by_email }), ownerId: Number(g.created_by),
        members: list, member: mine || list.some((m) => m.id === me), mine, canManage: mine || req.user.role === 'admin',
      };
    }),
  });
}));

router.post('/', wrap(async (req, res) => {
  const name = cleanName(req.body?.name);
  if (!name) throw new HttpError(400, 'Give the group a name');
  const ids = [...new Set((Array.isArray(req.body?.memberIds) ? req.body.memberIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const [r] = await appPool().query('INSERT INTO user_groups (name, created_by) VALUES (?, ?)', [name, req.user.id]);
  const gid = Number(r.insertId);
  const wanted = [...new Set([req.user.id, ...ids])];
  const [active] = await appPool().query('SELECT id FROM users WHERE is_active = 1 AND id IN (?)', [wanted]);
  const rows = active.map((u) => [gid, Number(u.id), req.user.id]);
  if (rows.length) await appPool().query('INSERT IGNORE INTO user_group_members (group_id, user_id, added_by) VALUES ?', [rows]);
  res.status(201).json({ ok: true, id: gid });
}));

router.post('/:id/name', wrap(async (req, res) => {
  const g = await loadGroup(req.user, req.params.id, { manage: true });
  const name = cleanName(req.body?.name);
  if (!name) throw new HttpError(400, 'Give the group a name');
  await appPool().query('UPDATE user_groups SET name = ? WHERE id = ?', [name, g.id]);
  res.json({ ok: true });
}));

router.post('/:id/members', wrap(async (req, res) => {
  const g = await loadGroup(req.user, req.params.id, { manage: true });
  const userId = Number(req.body?.userId);
  if (!Number.isInteger(userId) || userId <= 0) throw new HttpError(400, 'Pick a person');
  const [[u]] = await appPool().query('SELECT id FROM users WHERE id = ? AND is_active = 1', [userId]);
  if (!u) throw new HttpError(400, 'That person does not have access to Prism');
  await appPool().query('INSERT IGNORE INTO user_group_members (group_id, user_id, added_by) VALUES (?, ?, ?)', [g.id, userId, req.user.id]);
  res.json({ ok: true });
}));

router.delete('/:id/members/:userId', wrap(async (req, res) => {
  const userId = Number(req.params.userId);
  const leaving = userId === req.user.id;
  const g = await loadGroup(req.user, req.params.id, { manage: !leaving });
  if (leaving && g.mine) throw new HttpError(400, 'The person who made a group stays in it; remove the group instead');
  await appPool().query('DELETE FROM user_group_members WHERE group_id = ? AND user_id = ?', [g.id, userId]);
  res.json({ ok: true });
}));

router.delete('/:id', wrap(async (req, res) => {
  const g = await loadGroup(req.user, req.params.id, { manage: true });
  await appPool().query('UPDATE user_groups SET removed_at = UTC_TIMESTAMP() WHERE id = ?', [g.id]);
  res.json({ ok: true });
}));

export default { name: 'groups', order: 62, routes: router };
