// node src/modules/review/checks.test.mjs — the free checks of the nightly review.
import assert from 'node:assert/strict';
import { freeChecks, isHard } from './checks.js';

const kinds = (r) => r.issues.map((i) => i.kind);

// A clean answer: figures from the results, nothing failed.
const clean = freeChecks({ answer: 'There are 1,210 staff today.', question: 'How many staff?', database: 'AFDW',
  queries: [{ sql: 'SELECT COUNT(*) n FROM historical_employees' }], reruns: [{ text: 'n\n1210' }] });
assert.deepEqual(kinds(clean), []);

// A figure in no result.
const untraced = freeChecks({ answer: 'There are 1,250 staff.', queries: [{ sql: 'SELECT COUNT(*) n FROM historical_employees' }], reruns: [{ text: 'n\n1210' }] });
assert.deepEqual(kinds(untraced), ['untraced_figures']);
assert.equal(untraced.issues.some(isHard), false);

// RAZ comprehension averaged with the placeholder zeros; and done right.
const sqlKinds = (sql) => kinds(freeChecks({ answer: 'x', database: 'AFDW', queries: [{ sql }], reruns: [] }));
assert.ok(sqlKinds('SELECT grade, AVG(comprehension_score) FROM raz_assessment_data GROUP BY grade').includes('rule_raz_comprehension'));
assert.ok(!sqlKinds('SELECT grade, AVG(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END) FROM raz_assessment_data GROUP BY grade').includes('rule_raz_comprehension'));

// Staff from the wrong table; historical_employees is fine. Text dates.
assert.ok(sqlKinds('SELECT COUNT(*) FROM employees WHERE status = 1').includes('rule_staff_table'));
assert.ok(!sqlKinds('SELECT COUNT(*) FROM historical_employees').includes('rule_staff_table'));
assert.ok(sqlKinds('SELECT MAX(relieving_date) FROM historical_employees').includes('rule_text_dates'));
assert.ok(!sqlKinds("SELECT MAX(STR_TO_DATE(relieving_date, '%d-%b-%Y')) FROM historical_employees").includes('rule_text_dates'));

// Budget figures from donor (doubled FY 2027 rows); orgwise_budget and a Donor column are fine.
const budgetKinds = (sql) => kinds(freeChecks({ answer: 'x', database: 'Budget', queries: [{ sql }], reruns: [] }));
assert.ok(budgetKinds("SELECT SUM(Amount) FROM donor WHERE Year = 'FY 2027'").includes('rule_budget_table'));
assert.ok(budgetKinds('SELECT SUM(Amount) FROM `Budget`.`donor`').includes('rule_budget_table'));
assert.ok(!budgetKinds("SELECT SUM(Amount) FROM orgwise_budget WHERE Year = 'FY 2027'").includes('rule_budget_table'));
assert.ok(!budgetKinds("SELECT Donor, SUM(Amount) FROM expense_new WHERE Donor = '#Akanksha' GROUP BY Donor").includes('rule_budget_table'));

// Visits asked in a helpdesk chat, even with no query.
assert.ok(kinds(freeChecks({ answer: 'x', question: 'Which schools had no IT visit?', database: 'IT_helpdesk' })).includes('rule_visits_helpdesk'));

// Failed queries: all failed is hard; a later query that worked makes it soft.
const failedAll = freeChecks({ answer: 'x', queries: [{ sql: 'SELECT 1', error: 'Query execution was interrupted, maximum statement execution time exceeded' }] });
assert.deepEqual(kinds(failedAll), ['query_timeout']);
assert.ok(failedAll.issues.some(isHard));
const failedOne = freeChecks({ answer: 'x', queries: [{ sql: 'SELECT 1', error: 'Illegal mix of collations' }, { sql: 'SELECT 2' }], reruns: [{ text: 'x\n2' }] });
assert.equal(failedOne.issues.some(isHard), false);

// Hollow, empty and stopped answers.
assert.ok(kinds(freeChecks({ answer: 'The breakdown is in the table above.', queries: [{ sql: 'SELECT 1' }], reruns: [] })).includes('hollow'));
assert.ok(kinds(freeChecks({ answer: '  ' })).includes('empty'));
assert.ok(kinds(freeChecks({ answer: 'Partial', status: 'stopped' })).includes('stopped'));

console.log('review checks: all checks passed');
