// node src/financeAccess.test.mjs — the query rewrite for project-limited finance access (no database needed).
import assert from 'node:assert/strict';
import { scopeFinanceSql } from './financeAccess.js';

const P = ['BOPEMS'];
const hex = Buffer.from('BOPEMS').toString('hex');

// A project-tied table is shadowed by a CTE that keeps only the person's rows.
let out = scopeFinanceSql('Budget', P, "SELECT SUM(Amount) FROM donor WHERE Year = 'FY 2027'");
assert.match(out, /^WITH `donor` AS \(SELECT \* FROM `Budget`\.`donor` WHERE \(`Cost_Center` = _utf8mb4 X'/);
assert.ok(out.includes(hex));
assert.ok(out.endsWith("SELECT SUM(Amount) FROM donor WHERE Year = 'FY 2027'"));

// The person's own WITH is kept, with ours in front; RECURSIVE stays where it was.
out = scopeFinanceSql('Budget', P, 'WITH t AS (SELECT * FROM expense_new) SELECT COUNT(*) FROM t');
assert.match(out, /^WITH `expense_new` AS \(.*\), t AS \(SELECT \* FROM expense_new\) SELECT/);
out = scopeFinanceSql('Budget', P, 'with recursive t AS (SELECT 1) SELECT * FROM t, donor');
assert.match(out, /^WITH recursive `donor` AS /);

// Child tables follow their parent's cost centre.
out = scopeFinanceSql('Finance', P, 'SELECT COUNT(*) FROM epv_item');
assert.match(out, /`epv_item` AS \(SELECT \* FROM `Finance`\.`epv_item` WHERE `epv_id` IN \(SELECT id FROM `Finance`\.`epv` WHERE \(`cost_center_name` = /);
out = scopeFinanceSql('pazy', P, 'SELECT COUNT(*) FROM invoice_tags');
assert.match(out, /`invoice_id` IN \(SELECT id FROM `pazy`\.`invoices` WHERE \(`cost_centre` = /);

// Lookup tables and queries that name no project table are left alone.
assert.equal(scopeFinanceSql('Budget', P, 'SELECT * FROM gl_account_codes LIMIT 5'), 'SELECT * FROM gl_account_codes LIMIT 5');

// Ways around the shadowing are refused.
for (const sql of ['SELECT * FROM Budget.donor', 'SELECT * FROM `Budget` . `donor`', 'SELECT 1 FROM gl_account_codes, budget.expense_new', 'SHOW TABLES', 'DESCRIBE donor', 'SELECT * FROM information_schema.tables']) {
  assert.throws(() => scopeFinanceSql('Budget', P, sql), undefined, sql);
}

// Project names are values, never SQL: quotes and LIKE wildcards cannot change the query.
out = scopeFinanceSql('Budget', ["x' OR '1'='1", 'a%_'], 'SELECT 1 FROM donor');
assert.ok(!out.includes("OR '1'='1"));
assert.ok(out.includes(Buffer.from('% : a\\%\\_').toString('hex')));

console.log('financeAccess: all checks passed');
