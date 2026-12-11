// Fact of the day (user request, 29 Nov 2026): the empty chat shows one thing found in the records
// overnight, with a button that asks Prism about it. Needs migration 011.
//
// No model is involved. Each probe below is one fixed SELECT and a sentence built from its single row, so a
// fact cannot be invented and costs nothing. The job runs once a night, just after midnight IST (and 90 seconds after the server
// starts, if today has no facts yet), writes one row per probe to daily_facts, and GET /today gives each
// person one of today's facts that their role may see, a different one each day.
//
// The user ruled out scheduled reports on 13 Oct 2026; this was asked for knowing it needs a nightly job. It
// sends nothing to anyone: it only fills the line on the empty chat. Switch off with module.daily.enabled = 0.
//
// A probe's wording must stay true to its query. Add one only for data whose rules are known (RULES.md).
import { Router } from 'express';
import { appPool, appWrite, getSetting } from '../../appDb.js';
import { runReadOnlySql, loadSchema } from '../../schema.js';
import { canUseDatabase, allowedTableSet } from '../../access.js';

const plural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;

// Each probe's sql(today) counts from `today`, the Indian date its fact is filed under, given as DATE('YYYY-MM-DD').
// Never CURDATE() or NOW() in a probe: every connection runs on UTC (db.js), and at 00:05 IST the UTC date is
// still yesterday. Until 11 Dec 2026 the probes used CURDATE(), so on the 1st of each month the visits line
// called the whole of last month "so far this month", and the gaps and ticket ages were a day behind what Prism
// answered later that day.
const PROBES = [
  {
    key: 'it_visit_gap', database: 'tether_forms', tables: ['it_visit_submissions'],
    // school names as written on the visit forms; test rows and the office left out (RULES.md, Visits)
    sql: (today) => `SELECT COUNT(*) AS n, MAX(d) AS worst FROM (
            SELECT school_name, DATEDIFF(${today}, MAX(visit_date)) AS d FROM it_visit_submissions
             WHERE school_name NOT LIKE '%TEST%' AND school_name <> 'Central Office' GROUP BY school_name HAVING d > 30) x`,
    say: (r) => (Number(r.n) > 0 ? `${plural(r.n, 'school has', 'schools have')} had no IT visit for more than 30 days, going by the school names on the visit forms. The longest gap is ${r.worst} days.` : null),
    question: 'Which schools have had no IT visit in the last 30 days, and when was each one last visited?',
  },
  {
    key: 'it_visits_month', database: 'tether_forms', tables: ['it_visit_submissions'],
    sql: (today) => `SELECT SUM(visit_date >= DATE_FORMAT(${today}, '%Y-%m-01')) AS this_month,
                 SUM(visit_date >= DATE_FORMAT(${today} - INTERVAL 1 MONTH, '%Y-%m-01') AND visit_date < DATE_FORMAT(${today}, '%Y-%m-01')) AS last_month,
                 COUNT(DISTINCT CASE WHEN visit_date >= DATE_FORMAT(${today}, '%Y-%m-01') THEN school_name END) AS schools
            FROM it_visit_submissions WHERE school_name NOT LIKE '%TEST%'`,
    say: (r) => (Number(r.this_month) > 0 ? `The technology team has recorded ${plural(r.this_month, 'school visit', 'school visits')} so far this month, across ${plural(r.schools, 'place', 'places')}. Last month there were ${r.last_month}.` : null),
    question: 'How many IT visits were recorded each month this year, and which schools were visited most?',
  },
  {
    key: 'staff_moves', database: 'AFDW', tables: ['historical_employees'],
    // RULES.md, Employees: historical_employees only; never-joined statuses left out; relieving_date is text.
    // Joiners have no upper date: on 11 Dec 2026 no row of any status had a joining date after that day.
    sql: (today) => `SELECT SUM(date_of_joining >= DATE_FORMAT(${today} - INTERVAL 30 DAY, '%Y-%m-%d')) AS joined,
                 SUM(STR_TO_DATE(relieving_date, '%d-%b-%Y') BETWEEN ${today} - INTERVAL 30 DAY AND ${today}) AS left_n
            FROM historical_employees WHERE employee_status NOT IN ('Not Joining', 'Pending')`,
    say: (r) => (Number(r.joined) + Number(r.left_n) > 0 ? `In the last 30 days ${plural(Number(r.joined), 'person has', 'people have')} joined the staff and ${plural(Number(r.left_n), 'has', 'have')} left.` : null),
    question: 'Who joined and who left the staff in the last 30 days, by department?',
  },
  {
    key: 'raz_ready', database: 'AFDW', tables: ['raz_assessment_data'],
    // the largest round of the latest academic year; absent children left out (RULES.md, RAZ)
    sql: () => `SELECT r.assessment_type AS round_name, COUNT(*) AS assessed,
                 SUM(r.verdict IN ('Advance Student 1 Level', 'Raise a level, Assess again')) AS ready
            FROM raz_assessment_data r
            JOIN (SELECT academic_year, assessment_type FROM raz_assessment_data
                   WHERE academic_year = (SELECT MAX(academic_year) FROM raz_assessment_data)
                   GROUP BY academic_year, assessment_type ORDER BY COUNT(*) DESC LIMIT 1) t
              ON t.academic_year = r.academic_year AND t.assessment_type = r.assessment_type
           WHERE r.attendance = 'P' GROUP BY r.assessment_type`,
    say: (r) => (Number(r.assessed) > 0 && Number(r.ready) > 0
      ? `In the ${String(r.round_name).replace(/_/g, ' ')} reading assessment, ${Number(r.ready).toLocaleString('en-IN')} of ${Number(r.assessed).toLocaleString('en-IN')} children assessed (${Math.round((Number(r.ready) / Number(r.assessed)) * 100)}%) were marked to move up a reading level.`
      : null),
    question: 'In the latest RAZ assessment, how many children in each school were ready to move up a reading level?',
  },
  {
    key: 'helpdesk_open', database: 'IT_helpdesk', tables: ['tickets'],
    sql: (today) => `SELECT COUNT(*) AS open_n, MAX(DATEDIFF(${today}, DATE(created_at + INTERVAL 330 MINUTE))) AS oldest FROM tickets WHERE status NOT IN ('resolved', 'closed')`,
    say: (r) => (Number(r.open_n) > 0 ? `${plural(r.open_n, 'IT helpdesk ticket is', 'IT helpdesk tickets are')} open right now. The oldest was raised ${plural(r.oldest, 'day', 'days')} ago.` : null),
    question: 'How many helpdesk tickets are open right now, by school, and which have been open longest?',
  },
];

// The day is the Indian one, so "today's fact" changes at midnight IST.
const istDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

let running = false;
export async function findFacts() {
  if (running) return { skipped: true };
  running = true;
  const day = istDate();
  // The probes count from the same Indian day the facts are filed under. `day` is made by istDate() as
  // YYYY-MM-DD, never from a request, so it can go into the SQL text (runReadOnlySql takes no parameters).
  const today = `DATE('${day}')`;
  let written = 0;
  try {
    for (const p of PROBES) {
      try {
        const r = await runReadOnlySql(p.database, p.sql(today), { maxRows: 1, timeoutMs: 15000 });
        const headline = r.rows[0] ? p.say(r.rows[0]) : null;
        if (!headline) continue;
        const done = await appWrite(
          'INSERT IGNORE INTO daily_facts (fact_date, probe, database_name, tables_used, headline, question) VALUES (?, ?, ?, ?, ?, ?)',
          [day, p.key, p.database, JSON.stringify(p.tables), headline.slice(0, 300), p.question]);
        if (done?.affectedRows) written++;
      } catch (err) {
        console.warn(`[daily] probe ${p.key} skipped:`, err.message);
      }
    }
  } finally { running = false; }
  return { day, written };
}

async function enabled() { const f = await getSetting('module.daily.enabled', '1'); return f !== '0' && f !== 'false'; }

async function mayRead(user, fact) {
  if (!(await canUseDatabase(user, fact.database_name))) return false;
  let tables = []; try { tables = typeof fact.tables_used === 'string' ? JSON.parse(fact.tables_used) : fact.tables_used || []; } catch { /* none */ }
  let schema; try { schema = await loadSchema(fact.database_name); } catch { return false; }
  const allowed = await allowedTableSet(user, fact.database_name, schema.tables.map((t) => t.name));
  return !allowed || tables.every((t) => allowed.has(t));
}

const routes = Router();

// GET /api/modules/daily/today -> { fact: { headline, question, date } | null }
routes.get('/today', async (req, res) => {
  try {
    const day = istDate();
    const [rows] = await appPool().query("SELECT probe, database_name, tables_used, headline, question, DATE_FORMAT(fact_date, '%Y-%m-%d') AS day FROM daily_facts WHERE fact_date = ? ORDER BY probe", [day]);
    const visible = [];
    for (const f of rows) if (await mayRead(req.user, f)) visible.push(f);
    if (!visible.length) return res.json({ fact: null });
    // a different one each day, and not the same for everyone
    const n = Math.floor(Date.parse(day) / 86400e3) + Number(req.user.id || 0);
    const f = visible[n % visible.length];
    res.json({ fact: { headline: f.headline, question: f.question, date: f.day } });
  } catch {
    res.json({ fact: null }); // migration 011 not applied, or the app database is away: the line just does not show
  }
});

// Nightly just after midnight IST (00:05 IST = 18:35 UTC), so the new day has its facts from the start, and
// shortly after the server starts when today has nothing yet.
function msUntilNextRun() {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 18, 35, 0));
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next - now;
}
async function tick() {
  if (await enabled()) await findFacts().catch((err) => console.warn('[daily]', err.message));
  setTimeout(tick, msUntilNextRun()).unref();
}
setTimeout(async () => {
  try {
    const [[row]] = await appPool().query('SELECT COUNT(*) AS n FROM daily_facts WHERE fact_date = ?', [istDate()]);
    if (!Number(row.n) && (await enabled())) await findFacts();
  } catch { /* migration 011 not applied yet */ }
  setTimeout(tick, msUntilNextRun()).unref();
}, 90e3).unref();

export default { name: 'daily', order: 62, routes };
