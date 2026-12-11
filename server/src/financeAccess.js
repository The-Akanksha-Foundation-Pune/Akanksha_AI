// Finance access follows Kaleidoscope (user decision, 10 Dec 2026: "for any budget, finance or EPV question,
// first check the Kaleidoscope access for the finance dashboard").
//
// The databases Budget (budget and spend), Finance (EPV vouchers and payments) and pazy (vendor invoices and
// employee expenses) are open to a person only when Kaleidoscope would open its Finance dashboard for them, and
// only for the projects their Kaleidoscope finance profile covers. Everyone is checked, Prism admins included
// (user decision, same day). Only system work with no person behind it (eval runs, the nightly review) is not.
//
// Read-only, from the same rows Kaleidoscope reads (Kaleidoscope/global_settings.py
// resolve_finance_access_for_user and routes/finance.py _finance_access_context):
//   AFDW.global_settings  finance_config.assignments (email → profile), finance_config.profiles (project_scope
//                         all | assigned | selected, selected_projects), finance.school_leader_access_enabled,
//                         finance.drc_access_enabled, menu_settings.toggles.finance_enabled
//   AFDW.employees        department, designation, school_acronym ('Developer' = full access, as Kaleidoscope's
//                         developer list), cost_centre (the project of an "assigned" profile)
// Order, as in Kaleidoscope: developer → Finance menu switched off → email assignment → School Leader (when
// switched on) → Donor Relations and Communication (when switched on) → Finance or Technology department → none.
// Profiles also carry donor_scope, but Kaleidoscope never reads it (every profile says "all"), so donors are not
// limited here either. Anything unreadable closes the door (Kaleidoscope also fails closed for finance).
import mysql from 'mysql2';
import { getPool } from './db.js';

export const FINANCE_DBS = new Set(['Budget', 'Finance', 'pazy']);
const SOURCE_DB = 'AFDW';
const SETTINGS_TTL = 60_000;
const PERSON_TTL = 5 * 60_000;

let settingsCache = { at: 0, value: null };
const people = new Map(); // email -> { at, value }

const parse = (v) => {
  if (v == null || typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return v; }
};
const norm = (s) => String(s || '').split(/\s+/).join(' ').trim().toLowerCase();
const shortProject = (cc) => {
  const parts = String(cc || '').split(' : ').map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
};

async function settings() {
  if (settingsCache.value && Date.now() - settingsCache.at < SETTINGS_TTL) return settingsCache.value;
  const [rows] = await getPool(SOURCE_DB).query(
    "SELECT setting_type, setting_key, setting_value FROM global_settings WHERE (setting_type = 'finance_config' AND setting_key IN ('assignments', 'profiles')) OR (setting_type = 'finance' AND setting_key IN ('school_leader_access_enabled', 'drc_access_enabled')) OR (setting_type = 'menu_settings' AND setting_key = 'toggles')",
  );
  const get = (type, key) => parse(rows.find((r) => r.setting_type === type && r.setting_key === key)?.setting_value);
  const value = {
    assignments: Array.isArray(get('finance_config', 'assignments')) ? get('finance_config', 'assignments') : [],
    profiles: get('finance_config', 'profiles') || {},
    schoolLeader: get('finance', 'school_leader_access_enabled') === true,
    drc: get('finance', 'drc_access_enabled') === true,
    financeMenu: (get('menu_settings', 'toggles') || {}).finance_enabled !== false,
  };
  settingsCache = { at: Date.now(), value };
  return value;
}

async function person(email) {
  const hit = people.get(email);
  if (hit && Date.now() - hit.at < PERSON_TTL) return hit.value;
  const [rows] = await getPool(SOURCE_DB).query(
    'SELECT department, designation, school_acronym, cost_centre FROM employees WHERE LOWER(TRIM(work_email)) = ? LIMIT 1',
    [email],
  );
  const value = rows[0] || null;
  people.set(email, { at: Date.now(), value });
  return value;
}

const DEFAULT_PROFILES = { default_full: { project_scope: 'all' }, default_school_leader: { project_scope: 'assigned' } };
const profileById = (all, id) => {
  const list = Array.isArray(all) ? Object.fromEntries(all.map((p) => [p.id, p])) : all;
  return list?.[id] || DEFAULT_PROFILES[id] || null;
};

// { allowed, projects: null (all) | [short project names], via, reason }
export async function financeAccess(user) {
  if (!user) return { allowed: true, projects: null, via: 'system' };
  // accessEmail: an admin viewing Prism as someone else is checked as that person (auth module, View as).
  const email = norm(user.accessEmail || user.email);
  if (!email) return { allowed: false, projects: null, via: 'none', reason: 'no email' };
  try {
    const [s, p] = await Promise.all([settings(), person(email)]);
    if (p && norm(p.school_acronym) === 'developer') return { allowed: true, projects: null, via: 'developer' };
    if (!s.financeMenu) return { allowed: false, projects: null, via: 'none', reason: 'the Finance dashboard is switched off in Kaleidoscope' };
    let profile = null, via = 'none';
    const assigned = s.assignments.find((a) => norm(a?.type) === 'email' && norm(a?.value) === email);
    if (assigned) { profile = profileById(s.profiles, String(assigned.profile_id || '').trim()); via = 'assignment'; }
    if (!profile && p && norm(p.designation) === 'school leader' && s.schoolLeader) { profile = profileById(s.profiles, 'default_school_leader'); via = 'school leader'; }
    if (!profile && p && norm(p.department) === 'donor relations and communication' && s.drc) { profile = profileById(s.profiles, 'default_full'); via = 'department'; }
    if (!profile && p && ['finance', 'technology'].includes(norm(p.department))) { profile = profileById(s.profiles, 'default_full'); via = 'department'; }
    if (!profile) return { allowed: false, projects: null, via: 'none', reason: 'no Finance access in Kaleidoscope' };
    const scope = norm(profile.project_scope || 'all');
    if (scope === 'all') return { allowed: true, projects: null, via };
    const projects = scope === 'assigned'
      ? [shortProject(p?.cost_centre)].filter(Boolean)
      : [...new Set((Array.isArray(profile.selected_projects) ? profile.selected_projects : []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (!projects.length) return { allowed: false, projects: null, via, reason: 'a Kaleidoscope finance profile with no project' };
    return { allowed: true, projects, via };
  } catch (err) {
    console.warn('[finance access] could not read Kaleidoscope access, refusing:', err.message);
    return { allowed: false, projects: null, via: 'error', reason: 'Kaleidoscope access could not be checked' };
  }
}

export const isFinanceDb = (database) => FINANCE_DBS.has(database);

// May this person use this database at all? (Every non-finance database: yes, as far as this file is concerned.)
export async function financeAllows(user, database) {
  if (!isFinanceDb(database)) return true;
  return (await financeAccess(user)).allowed;
}

// The projects a person is limited to in a finance database, or null when not limited.
export async function financeProjects(user, database) {
  if (!isFinanceDb(database)) return null;
  const a = await financeAccess(user);
  return a.allowed ? a.projects : [];
}

// ---- Narrowing queries to the person's projects ----
// Every table a project-limited person may read in a finance database, and how its rows are tied to a project.
// `cc`: the row's own cost centre column (short name "BOPEMS" or path "Projects : Schools : Pune : BOPEMS", matched
// as Kaleidoscope does: equal, or ending in " : <name>"). `via`: the column that points at a parent table's id.
// `lookup`: no project in the rows and nothing about one project (account codes, expense heads, tags), open as is.
// A table not listed is hidden from project-limited people (people lists, vendors, cards, logs).
const SCOPED = {
  Budget: {
    donor: { cc: 'Cost_Center' },
    expense_new: { cc: 'Cost_Center' },
    orgwise_budget: { cc: 'Cost_Center' },
    gl_account_codes: { lookup: true },
  },
  Finance: {
    epv: { cc: 'cost_center_name' },
    epv_allocation: { cc: 'cost_center_name' },
    payment: { cc: 'cost_center' },
    epv_item: { via: 'epv_id', parent: 'epv' },
    epv_approval: { via: 'epv_id', parent: 'epv' },
    finance_entry: { via: 'epv_id', parent: 'epv' },
    location_payment_entry: { via: 'epv_id', parent: 'epv' },
    supplementary_document: { via: 'epv_id', parent: 'epv' },
    expense_head: { lookup: true },
    costcenter: { lookup: true },
    cc_mapping: { lookup: true },
    tds: { lookup: true },
  },
  pazy: {
    expenses: { cc: 'cost_centre' },
    invoices: { cc: 'cost_centre' },
    v_expense_pending_approval: { cc: 'cost_centre' },
    v_invoice_pending_approval: { cc: 'cost_centre' },
    expense_line_items: { via: 'expense_id', parent: 'expenses' },
    expense_tags: { via: 'expense_id', parent: 'expenses' },
    expense_audit_trail: { via: 'expense_id', parent: 'expenses' },
    expense_approval_chain: { via: 'expense_id', parent: 'expenses' },
    invoice_line_items: { via: 'invoice_id', parent: 'invoices' },
    invoice_tags: { via: 'invoice_id', parent: 'invoices' },
    invoice_audit_trail: { via: 'invoice_id', parent: 'invoices' },
    tags: { lookup: true },
    tag_values: { lookup: true },
    taxes: { lookup: true },
  },
};

// Tables a project-limited person may see in a finance database (lower case), or null when not limited.
export async function financeTableLimit(user, database) {
  const projects = await financeProjects(user, database);
  if (!projects) return null;
  return new Set(Object.keys(SCOPED[database] || {}).map((t) => t.toLowerCase()));
}

const q = (name) => '`' + String(name).replace(/`/g, '``') + '`';
// Project names go in as hex literals, so no name can break out of the string or trip the read-only keyword guard.
const lit = (s) => `_utf8mb4 X'${Buffer.from(String(s), 'utf8').toString('hex')}'`;
const like = (s) => lit('% : ' + String(s).replace(/[\\%_]/g, '\\$&'));
function ccCondition(col, projects) {
  return '(' + projects.map((p) => `${q(col)} = ${lit(p)} OR ${q(col)} LIKE ${like(p)}`).join(' OR ') + ')';
}

const ID = 'A-Za-z0-9_$';
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Rewrite a query so every project-tied table it names reads only the person's projects: each such table is
// shadowed by a common table expression of the same name that holds only their rows. Returns the SQL to run.
// Refuses what would step around the shadowing: the database's own name as a prefix (Budget.donor names the
// real table, not the CTE), and SHOW / DESCRIBE / information_schema.
export function scopeFinanceSql(database, projects, sql) {
  const tables = SCOPED[database] || {};
  const text = String(sql);
  if (new RegExp(`(?<![${ID}.\`])\`?${esc(database)}\`?\\s*\\.`, 'i').test(text)) {
    throw new Error(`Write table names without the database name (donor, not ${database}.donor).`);
  }
  if (/^\s*(SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(text) || /\b(information_schema|performance_schema|mysql|sys)\s*\./i.test(text)) {
    throw new Error('Schema browsing is not available here; use the tables listed');
  }
  const named = (t) => new RegExp(`(?<![${ID}.])\`?${esc(t)}\`?(?![${ID}])`, 'i').test(text);
  const real = (t) => `${q(database)}.${q(t)}`;
  const ctes = [];
  for (const [t, rule] of Object.entries(tables)) {
    if (rule.lookup || !named(t)) continue;
    const where = rule.cc
      ? ccCondition(rule.cc, projects)
      : `${q(rule.via)} IN (SELECT id FROM ${real(rule.parent)} WHERE ${ccCondition(tables[rule.parent].cc, projects)})`;
    ctes.push(`${q(t)} AS (SELECT * FROM ${real(t)} WHERE ${where})`);
  }
  if (!ctes.length) return text;
  const head = text.match(/^\s*WITH(\s+RECURSIVE)?\s+/i);
  if (head) return `WITH${head[1] || ''} ${ctes.join(', ')}, ${text.slice(head[0].length)}`;
  return `WITH ${ctes.join(', ')} ${text}`;
}

// The sentence the model gets about this person's finance access, or '' when there is nothing to say.
export async function financePromptNote(user, database) {
  if (!user) return '';
  const a = await financeAccess(user);
  if (!a.allowed) {
    return 'Finance access: this person does not have access to the Finance dashboard in Kaleidoscope, so Prism does not answer their questions about budgets, spending or utilisation, expense payment vouchers (EPV), payments, vendor invoices or Pazy expenses. For any such question, run no query, do not answer from other data, and tell them in one or two sentences that finance questions in Prism follow their Kaleidoscope Finance access, which they can ask the Finance team for.';
  }
  if (a.projects && isFinanceDb(database)) {
    return `Finance access: this person's Kaleidoscope finance profile covers only these projects (cost centres): ${a.projects.join(', ')}. Every query on this database already returns only rows for those projects, so organisation-wide totals are not available to them. Say in the answer that the figures cover only their projects. If they ask about another project, say it is outside their finance access.`;
  }
  return '';
}

export function clearFinanceCache() { settingsCache = { at: 0, value: null }; people.clear(); }
