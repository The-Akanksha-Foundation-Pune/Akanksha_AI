// Which guide topics, points and examples one person gets. Kept apart from the routes so it can be tested
// without a database: `tables` is { "<db>": { all: Set of lower-cased table names in the database,
// open: Set of those this person may read } }, and a database the person cannot use is simply not in it.
//
// A reference "db.table" is true (readable), false (closed to this person) or null (no such table any more:
// ignored, so a renamed table does not hide anything by itself; the caller logs it).
export function refState(tables, ref) {
  const dot = ref.indexOf('.');
  const db = tables[ref.slice(0, dot)];
  if (!db) return false;
  const name = ref.slice(dot + 1).toLowerCase();
  if (!db.all.has(name)) return null;
  return db.open.has(name);
}

// 'A.x|B.y' = either. True when one is readable; null when none exists; false otherwise.
function needState(tables, need) {
  const states = need.split('|').map((r) => refState(tables, r));
  if (states.includes(true)) return true;
  return states.every((s) => s === null) ? null : false;
}

const keep = (tables, items) => items.filter((i) => (i.needs || []).every((n) => needState(tables, n) !== false)).map((i) => i.text);

export function pickTopics(topics, tables) {
  const out = [];
  for (const t of topics) {
    const states = t.any.map((r) => refState(tables, r));
    // every table named is gone: fall back to "has something readable in one of those databases"
    const open = states.includes(true) || (states.every((s) => s === null) && t.any.some((r) => tables[r.split('.')[0]]?.open.size));
    if (!open) continue;
    const points = keep(tables, t.points);
    if (!points.length) continue;
    out.push({ id: t.id, title: t.title, about: t.about, points, examples: keep(tables, t.examples) });
  }
  return out;
}

// Table references that match no table, for the warning in the log.
export function unknownRefs(topics, tables) {
  const refs = new Set();
  for (const t of topics) {
    for (const r of t.any) refs.add(r);
    for (const i of [...t.points, ...t.examples]) for (const n of i.needs || []) for (const r of n.split('|')) refs.add(r);
  }
  return [...refs].filter((r) => tables[r.split('.')[0]] && refState(tables, r) === null);
}
