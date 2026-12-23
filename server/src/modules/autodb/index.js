// Auto database module: picks the database for a new chat from the question, so the user does not have to
// choose one in the header. A small Haiku call reads a catalog (database name + its table names, limited to what
// this user may see) and answers with one name. The chat then runs against that single database as before;
// a conversation still never mixes schemas.
// Each pick is written to api_requests with no user, conversation or message (11 Dec 2026): still charged to nobody
// (decision of 24 Nov 2026), but its cost now shows on the Admin pages and not only on Anthropic's bill.
import { Router } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { listDatabases, defaultDatabase, getPool } from '../../db.js';
import { loadSchema } from '../../schema.js';
import { getSetting, appWrite } from '../../appDb.js';
import { filterDatabases, allowedTableSet, accessKey } from '../../access.js';
import { financeAccess } from '../../financeAccess.js';
import { rulesText } from '../../rules.js';
import { costOf, priceFor } from '../usage/index.js';

const client = new Anthropic();
const MODEL = 'claude-haiku-5-5';
const EFFORT = 'low';
// Saved for an hour: picks are often more than five minutes apart, so a five-minute save would mostly be written
// again (at 1.25x input) instead of read back (at 0.1x).
const SAVE_1H = { type: 'ephemeral', ttl: '1h' };
const MAX_TABLES_PER_DB = 80;
const CATALOG_TTL_MS = 10 * 60_000;
const catalogs = new Map(); // role, the person's own access list and finance access -> { at, names, text, donors }

// One-line descriptions that table names alone cannot convey. An app_settings key dbinfo.<name> overrides an entry.
// Sources: AFDW and tether_forms from the project notes; Netsuite and akanksha_production from test questions on
// 16 Nov 2026; the rest inferred the same day from table names, row counts and last-update times. Inferred lines are
// a best reading, not confirmed by the data owners: correct them here when one is wrong.
export const DB_HINTS = {
  AFDW: 'main data warehouse and the current source for schools, students, enrolment, attendance and assessments (BOY/MOY/EOY, RAZ), and for employees and staff (headcount, joiners, leavers, attrition); attendance covers 2023-24 onwards; use it for any school or student question about those years or with no year given; it holds no inventory of devices or equipment, those questions go to fams_mysql_dev; its consultant_* tables are old copies, never use it for consultant questions',
  tether_forms: 'IT visit forms submitted by the technology team; its employees view is only a lookup for those forms, so employee, staff and attrition questions go to AFDW',
  Netsuite: 'historical student and attendance records from 2003-04 to 2023-24; use it only for attendance or student questions about academic years before 2023-24',
  akanksha_production: 'live alumni tracking, and the database every alumni question goes to (it also reads the alumni_connect database): alumni profiles, college and course by year, graduation, employment and income after school; no school assessments or attendance',
  alumni_connect: 'Alumni Connect programme records (student journeys, events, class sessions, opportunities, internships, career outcomes); alumni questions still go to akanksha_production, which reads this one as well',
  akanksha: 'not the live alumni database; never use it, alumni questions go to akanksha_production',
  Budget: 'budget versus actual spend: expense lines by donor, GL account code and organisation-wise budget; use for budget, utilisation and donor-wise expense',
  Finance: 'expense payment vouchers (EPV) and their approvals, items and allocations, payments, vendors, cost centres, expense heads and TDS; use for vouchers, vendor payments and finance entries',
  pazy: 'Pazy spend management: vendor invoices and their approval trail, employee expenses and reimbursements, corporate cards, purchase orders and tags',
  IT_helpdesk: 'IT helpdesk tickets with status, assignment, turnaround (TAT) events and SLA settings, plus the school-to-engineer mapping',
  TimeTable: 'school timetables: teachers, subjects, classes, period slots and teacher assignments per school',
  // Named _dev, but it is the asset register in use (user, 23 Dec 2026: "any asset or IT asset question" goes here).
  // Before, this line said "development database" and named no device, and "Give me number of Ipads in ABMPS" went to AFDW.
  fams_mysql_dev: 'the asset register, and the only source for any question about assets, IT assets, equipment, devices or inventory, also when the question names a school: how many iPads, tablets, laptops, desktops, iMacs, projectors, printers, televisions, monitors, routers, access points, switches or UPS units a school or office has, each item with its type, make, model, serial number, asset tag, condition and location; asset verification rounds and movements between locations. Not helpdesk tickets (IT_helpdesk) and not IT visit forms (tether_forms)',
  consultant_mgmt: 'consultant management, and the only source for any question about consultants: consultants, engagements and rates, work reports, invoices and approvals',
  consultant_mgmt_test: 'test copy of consultant management with almost no data; do not use unless the question names it',
  // Words taken from the screens of the Donor 360 app, which this database is behind (11 Dec 2026).
  dr_workspace: 'donor relations workspace, the data behind the Donor 360 (DR 360) app: donors and their category, city and status (active, prospect, historic), who looks after each donor (POC), the donor\'s contacts, yearly commitments (support by year, quantum, Local or FCRA), funding confirmed and received, MoUs and their instalments (tranches), proposals, engagements and meetings with donors, donor visits to schools, emails and calls logged, tasks and next steps, key dates and report deadlines, signed MoUs, reports and certificates sent to donors. Not budgets, spending or budget used, also for a named donor: those are in Budget',
  events_app: 'events calendar app (event types, cost centres, donor notifications); holds almost no event data yet',
  access_portal: 'access management portal: applications, roles, permissions and who holds which access',
};

// The donors on record, for the picker: "Who is the POC for Apple?" names no topic, and only the donor list
// says that Apple is a donor (user request, 11 Dec 2026). Read-only; refreshed with the catalog.
async function donorNames() {
  try {
    const [rows] = await getPool('dr_workspace').query('SELECT name FROM donors WHERE deleted_at IS NULL ORDER BY name LIMIT 300');
    const names = rows.map((r) => String(r.name || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    return names.join('; ');
  } catch (err) {
    console.warn('autodb: donor names not read:', err.message);
    return '';
  }
}

// "name (N tables): t1, t2, …" per visible database. An optional app_settings key dbinfo.<name> adds a one-line description.
async function catalogFor(user) {
  // The catalog depends on the role, the person's own databases and tables, and on Kaleidoscope finance access
  // (none, some projects, all).
  const fin = await financeAccess(user);
  const key = `${accessKey(user)}|${!fin.allowed ? 'none' : fin.projects ? 'projects' : 'all'}`;
  const hit = catalogs.get(key);
  if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit;
  const { databases } = await listDatabases();
  const visible = await filterDatabases(user, databases);
  const lines = [];
  const names = [];
  let donors = ''; // live donor names, when this person may read them
  for (const d of visible) {
    try {
      const schema = await loadSchema(d.name);
      const all = schema.tables.map((t) => t.name);
      const allowed = await allowedTableSet(user, d.name, all);
      // biggest tables first, so the ones that matter survive the cut and their size is visible
      const tables = schema.tables
        .filter((t) => !allowed || allowed.has(t.name))
        .sort((a, b) => (b.rows || 0) - (a.rows || 0))
        .map((t) => (t.rows >= 1000 ? `${t.name} (~${t.rows >= 1e6 ? (t.rows / 1e6).toFixed(1) + 'M' : Math.round(t.rows / 1000) + 'k'} rows)` : t.name));
      if (!tables.length) continue;
      const info = await getSetting(`dbinfo.${d.name}`, DB_HINTS[d.name] || '');
      const shown = tables.slice(0, MAX_TABLES_PER_DB).join(', ') + (tables.length > MAX_TABLES_PER_DB ? ', …' : '');
      if (d.name === 'dr_workspace' && (!allowed || allowed.has('donors'))) donors = await donorNames();
      lines.push(`${d.name} (${tables.length} tables)${info ? ` – ${info}` : ''}: ${shown}`);
      names.push(d.name);
    } catch (err) {
      console.warn(`autodb: skipped ${d.name}:`, err.message);
    }
  }
  const entry = { at: Date.now(), names, text: lines.join('\n'), donors };
  catalogs.set(key, entry);
  return entry;
}

// The pick's row in api_requests. No user, conversation or message: charged to nobody's credit and not counted as a
// prompt (quotas count message ids). database_name is the database picked; stop_reason is labelled the way the
// nightly review labels its calls, so these rows can be told apart.
async function recordPick(r, database, latencyMs) {
  const u = r.usage || {};
  const model = r.model || MODEL;
  const cost = costOf(u, await priceFor(model));
  await appWrite(
    `INSERT INTO api_requests (message_id, conversation_id, user_id, database_name, model, effort, round_no, stop_reason,
       input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, thinking_tokens, cost_usd, latency_ms)
     VALUES (NULL, NULL, NULL, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [database, model, EFFORT, `autodb:${r.stop_reason}`.slice(0, 32),
     u.input_tokens || 0, u.cache_read_input_tokens || 0, u.cache_creation_input_tokens || 0, u.output_tokens || 0,
     u.output_tokens_details?.thinking_tokens || 0, cost.toFixed(6), latencyMs],
  );
}

// record = false leaves the call out of api_requests (eval runs keep their model calls out of people's usage).
export async function pickDatabase(user, question, { current = '', previous = '', record = true } = {}) {
  const { names, text, donors } = await catalogFor(user);
  if (!names.length) throw new Error('No databases available');
  // In an ongoing chat the safe answer is to stay where the chat already is.
  const staying = current && names.includes(current) ? current : '';
  const fallback = staying || (names.includes(defaultDatabase()) ? defaultDatabase() : names[0]);
  if (names.length === 1) return { database: names[0], picked: false };
  const rules = rulesText();
  const started = Date.now();
  const r = await client.messages.create({
    model: MODEL,
    max_tokens: 300,
    output_config: { effort: EFFORT },
    // Stable text first, so later picks read the saved prompt back (11 Dec 2026: before, the whole prompt, rules file
    // included, was one unsaved string, with a follow-up's sentences in front of the rules). Block 1, the instructions
    // and the rules, is the same for everyone. Block 2, the donor list and the catalog, is one per access (role, the
    // person's own list of databases and tables, finance access) and changes when row counts do, so it has its own
    // save point and block 1 is still read back. Block 3 belongs to this conversation and is never saved. The blank
    // lines kept these parts apart when they were one string.
    system: [
      {
        type: 'text',
        text:
          'You route a question to the one MySQL database that most likely holds the data to answer it. ' +
          'Below is each database with a description where one exists, then its table names (largest first, with rough row counts). ' +
          'Trust a description over a table name: a similarly named table in another database may be old or about something else. ' +
          'Reply with only the database name, exactly as listed, and nothing else.' +
          // server/prompts/RULES.md: the data owners' rules. They beat descriptions, table names and staying put.
          (rules ? `\n\nRules from the data owners. A rule that names a database for a topic decides the answer, even for a follow-up, as long as that database is listed below. Where a rule says to ask the person something first (which POC, absent students), that is for a later step, not for you: never ask or answer, only name the database:\n${rules}` : ''),
        cache_control: SAVE_1H,
      },
      // The donor list goes with the catalog: both depend on what the person may open (whether dr_workspace's donors
      // and Budget are listed), so neither belongs in block 1. Kept apart from the catalog text itself: inside the
      // dr_workspace line the names made budget questions that mention a donor waver between databases (2 of 3 tries
      // right on 11 Dec 2026).
      {
        type: 'text',
        text: (donors ? `\n\nThese organisations are donors: ${donors}. A question that names one of them goes to ${names.includes('Budget') ? 'Budget when it asks about budget, spending or how much is used, and to ' : ''}dr_workspace ${names.includes('Budget') ? 'for anything else about the donor' : 'when it is about the donor'} (its POC or contacts, commitments, MoUs, instalments, proposals, meetings, tasks). The same holds when no donor is named: questions about donors as a group, CSR or FCRA funding committed or received, MoUs, proposals, engagements (the word on its own means engagements with donors), visits to schools by donors, companies or funders, next steps and report deadlines go to dr_workspace, and so does a question about the POC or contact person for a company, foundation or funder that is not in the list above.${names.includes('Budget') ? ' Budget, spending and utilisation questions go to Budget every time, whichever donor they name.' : ''}` : '') +
          `\n\n${text}`,
        cache_control: SAVE_1H,
      },
      {
        type: 'text',
        text: '\n\n' +
          (staying
            ? `This is a follow-up in a conversation that is using ${staying}.${previous ? ` The previous question was: "${String(previous).replace(/\s+/g, ' ').slice(0, 300)}".` : ''} ` +
              `A follow-up that refines, breaks down, corrects or continues the previous question stays on ${staying}, as does anything short or ambiguous. ` +
              `Reply with another database only when the new question is clearly about a different kind of data that ${staying} does not hold. ` +
              // Main had this text in front of the rules and the donor list, which then had the last word; here it
              // comes after them (it is the one part that changes per chat), so it says they still decide, naming
              // only the ones this prompt has.
              (rules && donors ? 'The rules from the data owners and the donor list above still decide where a question goes, follow-up or not. '
                : rules ? 'The rules from the data owners above still decide where a question goes, follow-up or not. '
                  : donors ? 'The donor list above still decides where a question about a donor goes, follow-up or not. ' : '')
            : '') +
          `If none clearly fits, reply with ${fallback}.`,
      },
    ],
    // The reminder sits after the question: with the POC rule in the rules text, the model sometimes wrote the
    // clarifying question itself ("Which POC do you mean?") in place of a database name (11 Dec 2026).
    messages: [{ role: 'user', content: `Question to route:\n${String(question).slice(0, 1500)}\n\nDo not answer it and do not ask anything back. Reply with only the name of the database.` }],
  });
  const answer = (r.content.find((b) => b.type === 'text')?.text || '').trim();
  // exact match first, then the longest listed name that appears in the reply
  const exact = names.find((n) => n.toLowerCase() === answer.toLowerCase().replace(/[`"'.\s]/g, ''));
  // Case matters here: a reply that says "Akanksha side POC" must not be read as the database `akanksha`
  // (it was, 11 Dec 2026, when the POC rule made the picker write a sentence instead of a name).
  const loose = [...names].sort((a, b) => b.length - a.length).find((n) => new RegExp(`(^|[^A-Za-z0-9_])${n}([^A-Za-z0-9_]|$)`).test(answer));
  if (!exact && !loose) console.warn('autodb: reply named no database:', answer.slice(0, 120));
  const database = exact || loose || fallback;
  // Not awaited: the person is waiting for the pick, and the row can follow it.
  if (record) recordPick(r, database, Date.now() - started).catch((err) => console.warn('autodb: could not record the pick:', err.message));
  return { database, picked: !!(exact || loose) };
}

const routes = Router();

// POST /api/modules/autodb/pick { question, current?, previous? } -> { database, picked }
// current/previous describe an ongoing chat: the pick then stays on `current` unless the question is clearly about other data.
routes.post('/pick', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'question is required' });
  try {
    res.json(await pickDatabase(req.user, question, { current: String(req.body?.current || ''), previous: String(req.body?.previous || '') }));
  } catch (err) {
    console.warn('autodb: pick failed:', err.message);
    res.status(500).json({ error: 'Could not choose a database' });
  }
});

export default { name: 'autodb', order: 2, routes };
