// "What can I ask?" follows each person's tables (user request, 15 Dec 2026). Before, the page was a fixed list
// in the browser, filtered by database only, so someone given two tables of the warehouse was shown every
// warehouse topic. Now GET /api/modules/guide/topics sends only the topics, points and example questions that
// the tables this person may read can answer: the same `filterDatabases` and `allowedTableSet` that the schema
// block and run_sql use, so role rules, the person's own list, table scope, private tables, Finance access from
// Kaleidoscope and View as all apply. No model call and nothing stored. Table names stay on the server.
import { Router } from 'express';
import { listDatabases } from '../../db.js';
import { loadSchema } from '../../schema.js';
import { filterDatabases, allowedTableSet } from '../../access.js';
import { TOPICS } from './topics.js';
import { pickTopics, unknownRefs } from './pick.js';

const DBS = [...new Set(TOPICS.flatMap((t) => [...t.any, ...[...t.points, ...t.examples].flatMap((i) => i.needs.flatMap((n) => n.split('|')))]).map((r) => r.split('.')[0]))];
const warned = new Set();

async function tablesFor(user) {
  const { databases } = await listDatabases();
  const visible = new Set((await filterDatabases(user, databases)).map((d) => d.name));
  const out = {};
  await Promise.all(DBS.filter((d) => visible.has(d)).map(async (db) => {
    try {
      const names = (await loadSchema(db)).tables.map((t) => t.name);
      const allowed = await allowedTableSet(user, db, names);
      out[db] = {
        all: new Set(names.map((n) => n.toLowerCase())),
        open: new Set((allowed ? names.filter((n) => allowed.has(n)) : names).map((n) => n.toLowerCase())),
      };
    } catch (err) {
      console.warn(`guide: skipped ${db}:`, err.message); // unreadable = closed
    }
  }));
  return out;
}

export async function topicsFor(user) {
  const tables = await tablesFor(user);
  for (const ref of unknownRefs(TOPICS, tables)) {
    if (!warned.has(ref)) { warned.add(ref); console.warn(`guide: no table ${ref}; update modules/guide/topics.js`); }
  }
  return pickTopics(TOPICS, tables);
}

const routes = Router();

routes.get('/topics', async (req, res) => {
  try {
    res.json({ topics: await topicsFor(req.user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default { name: 'guide', routes };
