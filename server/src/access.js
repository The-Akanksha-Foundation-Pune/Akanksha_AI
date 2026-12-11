// Role-based visibility of databases and tables, from the access_rules table.
// Semantics:
//   - admins see everything.
//   - a role with no rules sees everything.
//   - if a role has any `allow` rule with table_name NULL, only those databases are visible.
//   - inside a visible database, `deny` rules with a table hide that table; `allow` rules with tables
//     (when any exist for that database) restrict the role to just those tables.
import { appPool, allSettings } from './appDb.js';
import { loadSchema } from './schema.js';
import { financeAllows, financeTableLimit, isFinanceDb } from './financeAccess.js';

let cache = { at: 0, rules: [] };
const TTL = 30_000;

export async function allRules(force = false) {
  if (!force && Date.now() - cache.at < TTL) return cache.rules;
  try {
    const [rows] = await appPool().query('SELECT * FROM access_rules ORDER BY role, database_name, table_name');
    cache = { at: Date.now(), rules: rows };
  } catch (err) {
    console.warn('access_rules unavailable, treating as unrestricted:', err.message);
    cache.at = Date.now();
  }
  return cache.rules;
}

export const invalidateRules = () => { cache.at = 0; };

const isAdmin = (user) => !user || user.role === 'admin';
const tableRule = (r) => r.table_name && !r.column_name; // a rule about a whole table
const columnRule = (r) => !!r.column_name;

// ---- One person's own databases and tables (user request, 11 Dec 2026; migration 020, users.data_access). ----
// Chosen when the person is given access. null = no personal limit: the person sees what their role sees.
// Otherwise { database: '*' | [table, ...] }, and anything not named is closed to them. It only ever narrows
// what the role rules allow, and never applies to admins. A value that cannot be read closes everything
// rather than opening everything.
export function personAccess(user) {
  if (isAdmin(user)) return null;
  let v = user.data_access;
  if (v == null) return null;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return {}; } }
  if (v == null) return null;
  return typeof v === 'object' && !Array.isArray(v) ? v : {};
}
// A short text that differs whenever two people may see different things: for caches kept per role.
export const accessKey = (user) => `${user?.role || ''}|${JSON.stringify(personAccess(user) || null)}`;
// The same person without their personal limit: what their role alone would let them see.
const roleOnly = (user) => (user ? { ...user, data_access: null } : user);

export async function isRestricted(user) {
  if (isAdmin(user)) return false;
  if (personAccess(user)) return true;
  return (await allRules()).some((r) => r.role === user.role);
}

// Databases this user may see, given the full list.
// Finance databases (Budget, Finance, pazy) also need Finance access in Kaleidoscope, for everyone, admins
// included (financeAccess.js).
export async function filterDatabases(user, databases) {
  const out = [];
  for (const d of await filterByRole(user, databases)) if (await financeAllows(user, d.name)) out.push(d);
  return out;
}

async function filterByRole(user, databases) {
  if (isAdmin(user)) return databases;
  const own = personAccess(user);
  if (own) databases = databases.filter((d) => Object.hasOwn(own, d.name));
  const rules = (await allRules()).filter((r) => r.role === user.role);
  if (!rules.length) return databases;
  const allowedDbs = new Set(rules.filter((r) => r.effect === 'allow' && !columnRule(r)).map((r) => r.database_name));
  const deniedWholeDbs = new Set(rules.filter((r) => r.effect === 'deny' && r.table_name == null).map((r) => r.database_name));
  return databases.filter((d) => (allowedDbs.size ? allowedDbs.has(d.name) : true) && !deniedWholeDbs.has(d.name));
}

// Table names this user may see in one database, or null when unrestricted: the role's rules, narrowed by the
// person's own list.
export async function visibleTableSet(user, database, allTableNames) {
  if (isAdmin(user)) return null;
  const byRole = await roleTableSet(user, database, allTableNames);
  const own = personAccess(user);
  if (!own) return byRole;
  const mine = Object.hasOwn(own, database) ? own[database] : [];
  if (mine === '*') return byRole;
  const names = new Set((Array.isArray(mine) ? mine : []).map((t) => String(t).toLowerCase()));
  return new Set(allTableNames.filter((t) => names.has(t.toLowerCase()) && (!byRole || byRole.has(t))));
}

async function roleTableSet(user, database, allTableNames) {
  const rules = (await allRules()).filter((r) => r.role === user.role);
  if (!rules.length) return null;
  const forDb = rules.filter((r) => r.database_name === database);
  const allowedDbs = new Set(rules.filter((r) => r.effect === 'allow' && !columnRule(r)).map((r) => r.database_name));
  if (allowedDbs.size && !allowedDbs.has(database)) return new Set();
  if (forDb.some((r) => r.effect === 'deny' && r.table_name == null)) return new Set();
  const allowTables = forDb.filter((r) => r.effect === 'allow' && tableRule(r)).map((r) => r.table_name);
  const denyTables = new Set(forDb.filter((r) => r.effect === 'deny' && tableRule(r)).map((r) => r.table_name));
  const base = allowTables.length ? allTableNames.filter((t) => allowTables.includes(t)) : allTableNames;
  return new Set(base.filter((t) => !denyTables.has(t)));
}

export async function canUseDatabase(user, database) {
  if (isFinanceDb(database) && !(await financeAllows(user, database))) return false;
  if (isAdmin(user)) return true;
  const visible = await filterDatabases(user, [{ name: database }]);
  return visible.length === 1;
}

// ---- Admin-chosen tables the model may query, per database (app_settings key scope.<db> = JSON array). ----
// No entry = every table. Applies to everyone, admins included; role rules narrow further.
export async function scopeFor(database) {
  const raw = (await allSettings()).get(`scope.${database}`);
  if (!raw) return null;
  try { const list = JSON.parse(raw); return Array.isArray(list) ? new Set(list) : null; } catch { return null; }
}

// ---- Private data: closed to everyone, admins included (user request, 3 Dec 2026). ----
// An audit found that Prism would hand any signed-in person passwords, sign-in tokens, bank account numbers,
// Aadhaar and PAN numbers, phone numbers and home addresses, because nothing said otherwise. These lists are the
// lock: a private table is left out of the schema and refused by run_sql; a private column is left out of every
// table of its database and any query that names it is refused. Role rules in access_rules cannot open them.
// Personal details that are useful as grouped figures (date of birth, religion, caste, income) are not here:
// they are covered by the "Private information" rule in server/prompts/RULES.md.

// Whole tables, by name, in any database: sign-in sessions, OAuth tokens, one-time codes, approval links.
const PRIVATE_TABLE_RE = /(^|_)(sessions?|oauth_tokens?|otp_requests?|approval_tokens?)$/i;
// Login history (who signed in when) stays askable; the session id, IP and browser columns in it are private.
// `alumni_class_session` is a session held in a classroom, not a sign-in.
const TABLE_RE_EXCEPT = new Set(['user_sessions', 'gateway_sessions', 'alumni_class_session']);
// Whole tables, per database. '*' applies to every database.
const PRIVATE_TABLES = {
  // Alumni Connect's own workings: people's messages to each other, who is online, audit trail, admin list.
  alumni_connect: ['alumni_chat_message', 'alumni_team_message', 'alumni_team_read', 'alumni_presence',
    'alumni_connect_session', 'alumni_audit_log', 'alumni_admin_user', 'alumni_connect_migration'],
  akanksha_production: ['admin'],          // the alumni app's logins, with readable passwords
  akanksha: ['admin'],
  AFDW: ['ai_chat_history', 'consultant_persons'], // staff chats with the old Tether assistant; an old copy of consultants' personal details
  IT_helpdesk: ['itdesk_wa_messages'],     // WhatsApp messages
  IT_helpdesk_dev: ['itdesk_wa_messages'],
  consultant_mgmt: ['consultant_bank_accounts'],
  consultant_mgmt_test: ['consultant_bank_accounts'],
  events_app: ['GoogleCalendarConnection'],
};

// Columns, by name, in any database: secrets, bank and government identity numbers, phone numbers, network
// traces. Tested against the lower-cased column name, so `refreshToken`, `PAN No.` and `Adhar no` match too.
const PRIVATE_COLUMN_RE = new RegExp([
  'pass(word|wd)', 'pwd', '(^|_)otp(_|$)', 'token', 'secret', 'api_?key', 'session_id',
  'ifsc', 'aad?har', 'adhar', 'passport', '(^|[_ ])pan($|[_ .])', 'account[_ ]?n(o|umber)',
  '(^|_)(phone|mobile)(_no|_number|_normalized)?$', '^whatsapp$', 'contact_(no|number|phone)',
  'personal_email', '(^|_)ip(_|$)', 'user_agent',
].join('|'));
// Names the pattern would catch that are not private: "<database>.<column>", or "*.<column>".
const COLUMN_RE_EXCEPT = new Set([
  'Budget.account_number',   // a ledger account code, not a bank account
  '*.asset_phone',           // "owns a phone" in the alumni income survey
  'alumni_connect.session_id', // the id of a classroom session
  'alumni_connect.class_session_id',
]);
// More private columns, per database, that only make sense by name there: home addresses, personal emails.
// Also fields that repeat a closed number inside another value: a consultant's invoice number is built from
// their PAN (402 of 404 invoices on 3 Dec 2026), the invoice form repeats it, and a GST number contains it.
const PRIVATE_COLUMNS = {
  Netsuite: ['Email', 'Address'],
  akanksha_production: ['email_id', 'contact_details', 'email', 'address'],
  akanksha: ['email_id', 'contact_details', 'email', 'address'],
  alumni_connect: ['email', 'poc_email'],
  consultant_mgmt: ['email', 'address', 'invoice_no', 'form_data', 'gst_number', 'approval_audit'],
  consultant_mgmt_test: ['email', 'address', 'invoice_no', 'form_data', 'gst_number', 'approval_audit'],
  AFDW: ['address'],
  Finance: ['address'],
  dr_workspace: ['bday'],
  pazy: ['raw_json', 'gstin'],        // the payment system's raw records, which repeat vendors' PAN and bank details
};

// ---- Grouped figures only: what one consultant is paid (user decision, 3 Dec 2026). ----
// Totals and averages across consultants stay askable ("invoiced per month", "average day rate by cost centre");
// one consultant's invoice amount, amount payable or rate does not, for any role. run_sql enforces it on the
// query text (sql module, enforceGroupedOnly): a `columns` name may appear only inside SUM/AVG/MIN/MAX/COUNT,
// and a query that names one may not also name anything in `people`, nor use a row id other than to join two
// tables. This is a check on how the query is written, not proof about its result: a group that happens to hold
// one consultant still shows that person's figure, which is why RULES.md also says "fewer than 5", and why a
// printed table of these figures needs that replacement inside its query (smallGroupGuardMissing below).
const CONSULTANT_PAY = {
  columns: ['total_amount', 'amount_payable', 'rate_amount'],
  people: ['full_name', 'employee_code', 'consultant_persons', 'account_holder_name', 'netsuite_vendor_id',
    'invoice_number_prefix', 'reporting_manager_code', 'created_by', 'updated_by', 'role_description'],
  ids: ['id', 'engagement_id', 'invoice_id', 'report_id', 'submission_id', 'active_submission_key'],
  what: "an individual consultant's pay",
  unit: 'consultants', // who a group is counted in for "fewer than 5"
  counter: 'employee_code', // the column that tells one consultant from another (COUNT(DISTINCT ...) of it is allowed)
};
const GROUPED_ONLY = { consultant_mgmt: CONSULTANT_PAY, consultant_mgmt_test: CONSULTANT_PAY };
export const groupedOnly = (database) => GROUPED_ONLY[database] || null;

// Where a query names a rule's columns: [{ c, at }], whole words in any case. Both of run_sql's checks on these
// figures use it (sql module): enforceGroupedOnly and the printed-table check below.
const NAME_CHARS = 'A-Za-z0-9_$';
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function groupedColumnsIn(rule, sql) {
  if (!rule) return [];
  const text = String(sql);
  return rule.columns.flatMap((c) => [...text.matchAll(new RegExp(`(?<![${NAME_CHARS}])${escRe(c)}(?![${NAME_CHARS}])`, 'gi'))].map((m) => ({ c, at: m.index })));
}

// A table printed with run_sql's show_table is the query's own rows, printed unchanged under the answer, and the
// model can neither change nor take it back. So a query that names a grouped-only column is printed only when it
// writes "fewer than 5" itself, in a string literal (CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5'
// ELSE ... END). Added 11 Dec 2026: nothing applied the rule to printed tables, and 28 of the 36 cost centres with
// approved invoices had fewer than 5 consultants. Every role, admins included. Returns { rule, column, at,
// conditional, counted } (the first use of a column outside a guard; counted = the prefix of a guard that counts
// another table's consultants) for a query without one, else null.
// Every use of these columns must sit inside a guard: a CASE ... END that counts COUNT(DISTINCT <rule.counter>)
// against 5 and gives the literal for the small groups (tightened the same day, after review: the literal anywhere
// used to be enough, so a guard that counted invoices (COUNT(*) < 5), a second unguarded figure beside a guarded
// one, the words in a comment, or a guard the wrong way round (>= 5 THEN 'fewer than 5') all printed small groups;
// 25 cost centres with fewer than 5 consultants have 5 or more invoices). ORDER BY counts too: sorting by the real
// amounts places each hidden group among the shown ones.
// A figure taken over part of a group inside the aggregate (SUM(CASE WHEN month = 4 THEN amount END), SUM(IF(...)),
// one column per month or status) is never printed, guard or not: the guard counts the whole group, and on
// 11 Dec 2026 28 of the 41 month columns of the cost centres with 5 or more consultants covered fewer than 5.
// Such a table is written long instead (one row per group and month, each with its guard) or the condition moves to
// WHERE.
// The quote is a named group: a numbered one (\1) would point at whatever group comes first in the regex it is
// put in, and the count's table prefix (COUNTED) is a group too.
const FEWER_THAN_5 = `(?<fq>['"])[^'"\\n]*\\bfewer\\s+than\\s+5\\b[^'"\\n]*\\k<fq>`;
const SQL_PIECES = /'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`|\/\*[\s\S]*?\*\/|--(?=[\s\x00-\x1f]|$)[^\n]*|#[^\n]*/g;
// The query with its comments blanked out, the same length, so positions still match the query as written.
const blankComments = (sql) => String(sql).replace(SQL_PIECES, (m) => (/^['"`]/.test(m) ? m : m.replace(/[^\n]/g, ' ')));
// The same with the inside of every string blanked too (backticked names stay): brackets and words in a string
// then count for nothing.
export const blankStrings = (sql) => String(sql).replace(SQL_PIECES, (m) => (m[0] === '`' ? m : /^['"]/.test(m) ? m[0] + ' '.repeat(m.length - 2) + m[0] : m.replace(/[^\n]/g, ' ')));
// Whether a query has a comment (/* */, /*! */, -- or #) outside its strings. run_sql refuses them (sql module): a
// comment between a database's name and the dot (Budget/**/.expense_new) read another database past every check,
// and MySQL runs the inside of /*! ... */ as SQL. None of the 2,234 queries the model wrote up to 11 Dec 2026 had one.
export const hasSqlComment = (sql) => String(sql).replace(SQL_PIECES, (m) => (/^['"`]/.test(m) ? ' ' : '\u0000')).includes('\u0000');
// Each CASE ... END of the query, nested ones too, as [start, end]; words inside quotes or backticks do not count.
function caseSpans(text) {
  const spans = [], open = [];
  for (const m of text.matchAll(/'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`|\b(CASE|END)\b/gi)) {
    if (!m[1]) continue;
    if (m[1].toUpperCase() === 'CASE') open.push(m.index);
    else if (open.length) spans.push([open.pop(), m.index + m[0].length]);
  }
  return spans;
}
// The count of consultants, with the table prefix it is written with kept as q (or qb when backticked).
const COUNTED = (counter) => `COUNT\\s*\\(\\s*DISTINCT\\s+(?:(?:\`(?<qb>[^\`]+)\`|(?<q>\\w+))\\s*\\.\\s*)?\`?${counter ? escRe(counter) : '\\w+'}\`?\\s*\\)`;
// A guard: a CASE whose first test is the count and whose small groups get the literal. Either
// "CASE WHEN <count> < 5 (or <= 4) THEN '…fewer than 5…' …", or "CASE WHEN <count> >= 5 (or > 4) THEN … ELSE
// '…fewer than 5…' END" with no other WHEN at that level (a second WHEN would be reached by small groups).
const guardShapes = (counter) => [
  new RegExp(`^CASE\\s+WHEN\\s+${COUNTED(counter)}\\s*(?:<\\s*5|<=\\s*4)(?![\\d.])\\s*THEN\\s+${FEWER_THAN_5}`, 'i'),
  new RegExp(`^CASE\\s+WHEN\\s+${COUNTED(counter)}\\s*(?:>=\\s*5|>\\s*4)(?![\\d.])\\s*THEN\\b(?:(?!\\bWHEN\\b)[\\s\\S])*\\bELSE\\s+${FEWER_THAN_5}\\s*END$`, 'i'),
];
// The aggregate (SUM, AVG, …) whose brackets enclose position `at`, as [open, close] around its argument, or null.
const AGGREGATE = /\b(?:SUM|AVG|MIN|MAX|COUNT|STD|STDDEV|STDDEV_POP|STDDEV_SAMP|VARIANCE|VAR_POP|VAR_SAMP|GROUP_CONCAT|JSON_ARRAYAGG|JSON_OBJECTAGG|BIT_AND|BIT_OR|BIT_XOR)\s*$/i;
function aggregateAround(text, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (text[i] === ')') depth++;
    else if (text[i] === '(') {
      if (depth > 0) { depth--; continue; }
      if (!AGGREGATE.test(text.slice(Math.max(0, i - 40), i))) continue;
      let d = 0;
      for (let j = i; j < text.length; j++) {
        if (text[j] === '(') d++;
        else if (text[j] === ')' && --d === 0) return [i, j];
      }
      return [i, text.length];
    }
  }
  return null;
}
// The table prefix written before position `at` ("i" for i.total_amount or `i`.`total_amount`), or '' for none.
const QUALIFIER = /(?:`([^`]+)`|([A-Za-z0-9_$]+))\s*\.\s*`?$/;
export const qualifierBefore = (text, at) => { const m = QUALIFIER.exec(String(text).slice(0, at)); return m ? m[1] || m[2] : ''; };
// The query level that holds position `at`: the inside of the innermost bracketed SELECT (or WITH) around it, as
// [start, end], or the whole query. Brackets inside backticked names count for nothing.
const unnamed = (text) => String(text).replace(/`[^`]*`/g, (m) => '`' + 'x'.repeat(Math.max(0, m.length - 2)) + '`');
function levelAround(text, at) {
  const t = unnamed(text), open = [];
  let best = null;
  const isLevel = (a, b) => /^\s*(?:SELECT|WITH)\b/i.test(t.slice(a + 1, b));
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '(') open.push(i);
    else if (t[i] === ')' && open.length) {
      const a = open.pop();
      if (a < at && at < i && (!best || a > best[0]) && isLevel(a, i)) best = [a, i];
    }
  }
  for (const a of open) if (a < at && (!best || a > best[0]) && isLevel(a, t.length)) best = [a, t.length];
  return best ? [best[0] + 1, best[1]] : [0, t.length];
}
// Whether that level reads a single table: its own FROM (bracketed parts blanked) has no JOIN and no comma. Then
// a bare employee_code and a bare amount, or one with a prefix and one without, come from the same table.
function readsOneTable(text, at) {
  const [start, end] = levelAround(text, at);
  const t = unnamed(text);
  let level = '', depth = 0;
  for (let i = start; i < end; i++) {
    const ch = t[i];
    if (ch === ')') depth = Math.max(0, depth - 1);
    level += depth > 0 ? ' ' : ch;
    if (ch === '(') depth++;
  }
  let from0 = 0; // the SELECT this position belongs to (a UNION has several at one level)
  for (const m of level.matchAll(/\bSELECT\b/gi)) if (m.index < at - start) from0 = m.index;
  const from = /\bFROM\b([\s\S]*?)(?=\b(?:WHERE|GROUP\s+BY|HAVING|WINDOW|ORDER\s+BY|LIMIT|UNION|INTERSECT|EXCEPT|FOR|LOCK|INTO)\b|$)/i.exec(level.slice(from0));
  return !from || !/JOIN\b|,/i.test(from[1]);
}
// An argument that picks rows: a CASE, IF(), or a comparison (SUM(amount * (month = 4))).
const PICKS_ROWS = /\bCASE\b|\bIF\s*\(|<>|!=|<=|>=|[<>=]|\bIN\s*\(|\bLIKE\b|\bBETWEEN\b|\bREGEXP\b/i;
export function smallGroupGuardMissing(database, sql) {
  const rule = groupedOnly(database);
  if (!rule) return null;
  const text = blankComments(sql);
  const plain = blankStrings(sql); // for brackets and words: strings blanked
  const hits = groupedColumnsIn(rule, plain);
  if (!hits.length) return null;
  const shapes = guardShapes(rule.counter);
  const guards = [];
  for (const [a, b] of caseSpans(text)) {
    const m = shapes.map((re) => re.exec(text.slice(a, b))).find(Boolean);
    if (m) guards.push({ a, b, counter: m.groups?.qb ?? m.groups?.q ?? '' });
  }
  for (const h of hits) {
    const agg = aggregateAround(plain, h.at);
    if (agg && PICKS_ROWS.test(plain.slice(agg[0] + 1, agg[1]))) return { rule, column: h.c, at: h.at, conditional: true };
    const around = guards.filter((g) => h.at > g.a && h.at < g.b);
    if (!around.length) return { rule, column: h.c, at: h.at, conditional: false };
    // The guard must count the consultants this amount belongs to (re-check, 11 Dec 2026: from consultant_engagements
    // LEFT JOIN the invoices, COUNT(DISTINCT e.employee_code) counted every engaged consultant while the sum covered
    // only those who invoiced, and 11 of 14 such figures were for 1 to 4 people). So the count and the amount have
    // the same table prefix, or the query level reads one table; and the amount sits at the guard's own level, not
    // in a subquery inside it, which could pick any rows.
    const prefix = qualifierBefore(plain, h.at);
    const level = levelAround(plain, h.at)[0];
    const counts = (g) => levelAround(plain, g.a)[0] === level && ((prefix && g.counter === prefix) || readsOneTable(plain, h.at));
    if (!around.some(counts)) return { rule, column: h.c, at: h.at, conditional: false, counted: around[0].counter };
  }
  return null;
}

export function privateTables(database, allTableNames) {
  const named = new Set((PRIVATE_TABLES[database] || []).map((t) => t.toLowerCase()));
  return new Set(allTableNames.filter((t) => named.has(t.toLowerCase()) || (PRIVATE_TABLE_RE.test(t) && !TABLE_RE_EXCEPT.has(t.toLowerCase()))));
}

export function isPrivateColumn(database, column) {
  const name = String(column).toLowerCase();
  if ((PRIVATE_COLUMNS[database] || []).some((c) => c.toLowerCase() === name)) return true;
  if (COLUMN_RE_EXCEPT.has(`${database}.${name}`) || COLUMN_RE_EXCEPT.has(`*.${name}`)) return false;
  return PRIVATE_COLUMN_RE.test(name);
}

// Private columns of one database as "table.column" in lower case. A name that is private in one table is
// private in every table of that database, because run_sql refuses by the name alone.
async function privateColumnKeys(database) {
  const out = new Set();
  let schema;
  try { schema = await loadSchema(database); } catch { return out; }
  const names = new Set();
  for (const t of schema.tables) for (const c of t.columns) if (isPrivateColumn(database, c.name)) names.add(c.name.toLowerCase());
  for (const t of schema.tables) for (const c of t.columns) if (names.has(c.name.toLowerCase())) out.add(`${t.name}.${c.name}`.toLowerCase());
  return out;
}

// Tables the model may use for this user in this database: scope ∩ role visibility, minus private tables. null = all.
export async function allowedTableSet(user, database, allTableNames) {
  const scope = await scopeFor(database);
  const role = await visibleTableSet(user, database, allTableNames);
  const priv = privateTables(database, allTableNames);
  const fin = await financeTableLimit(user, database); // a project-limited finance profile: project-tied tables only
  if (!scope && !role && !priv.size && !fin) return null;
  let base = scope ? allTableNames.filter((t) => scope.has(t)) : allTableNames;
  if (role) base = base.filter((t) => role.has(t));
  if (fin) base = base.filter((t) => fin.has(t.toLowerCase()));
  if (priv.size) base = base.filter((t) => !priv.has(t));
  return new Set(base);
}

// What the person's own list keeps from them, and nothing else: databases and tables their role could read but
// that were not chosen for them. Prism is told about these so it can say "you have not been given access to
// that" (user request, 11 Dec 2026). Private tables, tables outside the admin's scope and anything the role's
// rules hide are not in it: those keep looking absent.
export async function withheldDatabases(user, databases) {
  if (!personAccess(user)) return [];
  const mine = new Set((await filterDatabases(user, databases)).map((d) => d.name));
  return (await filterDatabases(roleOnly(user), databases)).filter((d) => !mine.has(d.name));
}
export async function withheldTables(user, database, allTableNames) {
  if (!personAccess(user)) return [];
  const mine = await allowedTableSet(user, database, allTableNames);
  if (!mine) return [];
  const byRole = await allowedTableSet(roleOnly(user), database, allTableNames);
  return allTableNames.filter((t) => !mine.has(t) && (!byRole || byRole.has(t)));
}

// Columns hidden from this user in one database, as a Set of "table.column" in lower case: the private columns
// above (everyone, admins included) plus the ones the role's own rules hide.
export async function hiddenColumns(user, database) {
  const out = await privateColumnKeys(database);
  if (isAdmin(user)) return out;
  const rules = (await allRules()).filter((r) => r.role === user.role && r.database_name === database && columnRule(r) && r.effect === 'deny');
  for (const r of rules) out.add(`${r.table_name}.${r.column_name}`.toLowerCase());
  return out;
}

// ---- Linked databases: the one case where a query may read a second database. ----
// A chat still has one database, but some topics are recorded in two (rule in server/prompts/RULES.md: alumni
// questions look at akanksha_production and alumni_connect). For a database listed here, run_sql also accepts
// `other.table` references to its linked databases, and the schema block describes them. Every other
// cross-database reference stays refused. The person's own access rules still apply to the linked database:
// one they cannot see is left out, and its hidden tables and columns stay hidden.
// An entry is a database name (all of it, as far as the person's access allows) or { db, tables } to link only
// the tables named: IT_helpdesk needs the staff list to tell who raised a ticket, not the other 115 AFDW tables.
const LINKED_DATABASES = {
  akanksha_production: ['alumni_connect'],
  alumni_connect: ['akanksha_production'],
  IT_helpdesk: [{ db: 'AFDW', tables: ['historical_employees'] }],
  // Donor relations records staff by employee code (who looks after a donor, who a task is assigned to); the
  // names are in the staff list. Without it "Who is the POC for Apple?" could only be answered with a code.
  dr_workspace: [{ db: 'AFDW', tables: ['historical_employees'] }],
};
const linkName = (entry) => (typeof entry === 'string' ? entry : entry.db);

// The tables of `linked` that a chat on `database` may read: a lower-case Set, or null when the whole database
// is linked.
export function linkedTableLimit(database, linked) {
  const entry = (LINKED_DATABASES[database] || []).find((e) => linkName(e) === linked);
  return entry && typeof entry !== 'string' ? new Set(entry.tables.map((t) => t.toLowerCase())) : null;
}

export async function linkedDatabases(user, database) {
  const out = [];
  for (const name of (LINKED_DATABASES[database] || []).map(linkName)) if (await canUseDatabase(user, name)) out.push(name);
  return out;
}
