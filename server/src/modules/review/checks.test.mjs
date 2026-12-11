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

// RAZ comprehension averaged with the placeholder zeros; and done right. The filter counts only where it applies
// to the average: in the AVG, in the WHERE of the SELECT that averages, or in what that SELECT reads from.
const sqlKinds = (sql) => kinds(freeChecks({ answer: 'x', database: 'AFDW', queries: [{ sql }], reruns: [] }));
const razZeros = (sql) => sqlKinds(sql).includes('rule_raz_comprehension');
assert.ok(razZeros('SELECT grade, AVG(comprehension_score) FROM raz_assessment_data GROUP BY grade')); // plain, no filter
assert.ok(!razZeros('SELECT grade, AVG(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END) FROM raz_assessment_data GROUP BY grade'));
assert.ok(!razZeros("SELECT grade, COUNT(*) AS assessed, ROUND(AVG(comprehension_score), 1) FROM raz_assessment_data WHERE academic_year = '2026-2027' AND comprehension IS NOT NULL GROUP BY grade"));
// The halfway mistake: the assessed children counted, every child averaged.
assert.ok(razZeros("SELECT grade, SUM(CASE WHEN comprehension IS NOT NULL THEN 1 ELSE 0 END) AS assessed, ROUND(AVG(comprehension_score), 1) FROM raz_assessment_data WHERE academic_year = '2026-2027' GROUP BY grade"));
assert.ok(razZeros('SELECT r.grade, COUNT(CASE WHEN r.comprehension IS NOT NULL THEN 1 END) AS assessed, AVG(r.comprehension_score) FROM raz_assessment_data r GROUP BY r.grade'));
assert.ok(razZeros('SELECT division, AVG(comprehension_score) FROM raz_assessment_data GROUP BY division HAVING SUM(comprehension IS NOT NULL) >= 5'));
assert.ok(razZeros('SELECT grade, (SELECT COUNT(*) FROM raz_assessment_data x WHERE x.grade = r.grade AND x.comprehension IS NOT NULL) AS assessed, AVG(comprehension_score) FROM raz_assessment_data r GROUP BY grade'));
// A comment or a quoted text is not a filter.
assert.ok(razZeros('SELECT AVG(comprehension_score) FROM raz_assessment_data -- comprehension IS NOT NULL'));
assert.ok(razZeros("SELECT AVG(comprehension_score) FROM raz_assessment_data WHERE note <> 'comprehension IS NOT NULL'"));
// Filtered rows read from a WITH table or a subquery, a filter in a JOIN's ON, quoted names: right.
assert.ok(!razZeros('WITH assessed AS (SELECT grade, comprehension_score FROM raz_assessment_data WHERE comprehension IS NOT NULL) SELECT grade, AVG(comprehension_score) FROM assessed GROUP BY grade'));
assert.ok(!razZeros('SELECT grade, AVG(comprehension_score) FROM (SELECT * FROM raz_assessment_data WHERE comprehension IS NOT NULL) t GROUP BY grade'));
assert.ok(!razZeros('SELECT s.name, AVG(r.comprehension_score) FROM schools s JOIN raz_assessment_data r ON r.school_id = s.id AND r.comprehension IS NOT NULL GROUP BY s.name'));
assert.ok(!razZeros('SELECT r.grade, AVG(`r`.`comprehension_score`) FROM `raz_assessment_data` `r` WHERE `r`.`comprehension` IS NOT NULL GROUP BY r.grade'));
// A WITH table that is not filtered, next to one that is, still counts every child.
assert.ok(razZeros('WITH n AS (SELECT grade, COUNT(*) c FROM raz_assessment_data WHERE comprehension IS NOT NULL GROUP BY grade), a AS (SELECT grade, AVG(comprehension_score) s FROM raz_assessment_data GROUP BY grade) SELECT * FROM n JOIN a USING (grade)'));
// The halfway mistake written as a join: a filtered count beside rows read straight from the table, which are
// averaged with their zeros. As a joined subquery, a WITH table, LEFT JOIN ... USING, a comma join, and an outer
// AVG over an unfiltered WITH table joined to a filtered one.
const COUNTED = '(SELECT grade, COUNT(*) assessed FROM raz_assessment_data WHERE comprehension IS NOT NULL GROUP BY grade)';
assert.ok(razZeros(`SELECT r.grade, t.assessed, AVG(r.comprehension_score) FROM raz_assessment_data r JOIN ${COUNTED} t ON t.grade = r.grade GROUP BY r.grade, t.assessed`));
assert.ok(razZeros(`WITH t AS ${COUNTED} SELECT r.grade, t.assessed, AVG(r.comprehension_score) FROM raz_assessment_data r JOIN t ON t.grade = r.grade GROUP BY r.grade, t.assessed`));
assert.ok(razZeros(`SELECT grade, t.assessed, AVG(r.comprehension_score) FROM raz_assessment_data r LEFT JOIN ${COUNTED} t USING (grade) GROUP BY grade, t.assessed`));
assert.ok(razZeros('SELECT r.grade, AVG(r.comprehension_score) FROM raz_assessment_data r, (SELECT COUNT(*) n FROM raz_assessment_data WHERE comprehension IS NOT NULL) t GROUP BY r.grade'));
assert.ok(razZeros(`WITH n AS ${COUNTED}, a AS (SELECT grade, comprehension_score FROM raz_assessment_data) SELECT grade, n.assessed, AVG(a.comprehension_score) FROM n JOIN a USING (grade) GROUP BY grade, n.assessed`));
// A filter inside IN (...) picks children, not rows: their unassessed rows are still averaged.
assert.ok(razZeros('SELECT grade, AVG(comprehension_score) FROM raz_assessment_data WHERE student_id IN (SELECT student_id FROM raz_assessment_data WHERE comprehension IS NOT NULL) GROUP BY grade'));
// Right: the averaged WITH table filtered too; the filter inside brackets in the WHERE; a NULL test written another way.
assert.ok(!razZeros(`WITH n AS ${COUNTED}, a AS (SELECT grade, comprehension_score FROM raz_assessment_data WHERE comprehension IS NOT NULL) SELECT grade, n.assessed, AVG(a.comprehension_score) FROM n JOIN a USING (grade) GROUP BY grade, n.assessed`));
assert.ok(!razZeros("SELECT grade, AVG(comprehension_score) FROM raz_assessment_data WHERE (academic_year = '2026-2027' AND comprehension IS NOT NULL) GROUP BY grade"));
assert.ok(!razZeros('SELECT grade, AVG(CASE WHEN comprehension IS NULL THEN NULL ELSE comprehension_score END) FROM raz_assessment_data GROUP BY grade'));
assert.ok(!razZeros('SELECT grade, AVG(IF(ISNULL(r.comprehension), NULL, r.comprehension_score)) FROM raz_assessment_data r GROUP BY grade'));
// Review, 11 Dec 2026: NULL turned into 0 inside the AVG still averages the zeros; the score under another name
// (7 of 51 real queries renamed it) is still the score; a filtered source joined with STRAIGHT_JOIN, or read as r.*
// beside other columns, still counts.
assert.ok(razZeros('SELECT grade, AVG(CASE WHEN comprehension IS NULL THEN 0 ELSE comprehension_score END) FROM raz_assessment_data GROUP BY grade'));
assert.ok(razZeros('SELECT grade, AVG(IF(ISNULL(comprehension), 0, comprehension_score)) FROM raz_assessment_data GROUP BY grade'));
assert.ok(!razZeros('SELECT grade, AVG(IF(comprehension IS NULL, NULL, comprehension_score)) FROM raz_assessment_data GROUP BY grade'));
assert.ok(razZeros("WITH a AS (SELECT grade, comprehension_score cs FROM raz_assessment_data WHERE attendance = 'P') SELECT grade, AVG(cs) FROM a GROUP BY grade"));
assert.ok(razZeros('SELECT grade, AVG(t.score) FROM (SELECT grade, comprehension_score AS score FROM raz_assessment_data) t GROUP BY grade'));
assert.ok(!razZeros('WITH a AS (SELECT grade, comprehension_score cs FROM raz_assessment_data WHERE comprehension IS NOT NULL) SELECT grade, AVG(cs) FROM a GROUP BY grade'));
assert.ok(!razZeros('SELECT grade, AVG(t.score) FROM (SELECT grade, comprehension_score AS score FROM raz_assessment_data WHERE comprehension IS NOT NULL) t GROUP BY grade'));
assert.ok(!razZeros('WITH a AS (SELECT * FROM raz_assessment_data WHERE comprehension IS NOT NULL) SELECT s.city, AVG(a.comprehension_score) FROM schools s STRAIGHT_JOIN a ON a.school_id = s.id GROUP BY s.city'));
assert.ok(!razZeros('SELECT t.city, AVG(t.comprehension_score) FROM (SELECT s.city, r.* FROM schools s JOIN raz_assessment_data r ON r.school_id = s.id WHERE r.comprehension IS NOT NULL) t GROUP BY t.city'));
assert.ok(!razZeros('SELECT grade, COUNT(*) FROM raz_assessment_data WHERE comprehension_score > 50 GROUP BY grade')); // no average
// A query with many WITH tables that each read two earlier ones (every path followed, about 75,000 of them) is read
// in bounded time: judged or not, it must not hang the night's run.
const chain = Array.from({ length: 24 }, (_, i) => `c${i} AS (SELECT * FROM ${i > 1 ? `c${i - 1} JOIN c${i - 2} USING (grade)` : i ? 'c0' : 'raz_assessment_data WHERE comprehension IS NOT NULL'})`);
const t0 = Date.now();
razZeros(`WITH ${chain.join(', ')} SELECT AVG(comprehension_score) FROM c23 JOIN c22 USING (grade)`);
assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);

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

// Visits asked in a helpdesk chat: answered with queries on the tickets is flagged; declining, or asking for a new
// chat, with no query is what RULES.md asks for, so it is not.
const visit = { question: 'Which schools had no IT visit last month?', database: 'IT_helpdesk' };
assert.ok(kinds(freeChecks({ ...visit, answer: 'x', queries: [{ sql: 'SELECT school_acronym, COUNT(*) FROM tickets GROUP BY school_acronym' }], reruns: [] })).includes('rule_visits_helpdesk'));
assert.deepEqual(kinds(freeChecks({ ...visit, answer: 'IT visits are kept in the visit forms, not with the helpdesk tickets. Please ask this again in a new chat.' })), []);

// Failed queries: all failed is hard; a later query that worked makes it soft.
const failedAll = freeChecks({ answer: 'x', queries: [{ sql: 'SELECT 1', error: 'Query execution was interrupted, maximum statement execution time exceeded' }] });
assert.deepEqual(kinds(failedAll), ['query_timeout']);
assert.ok(failedAll.issues.some(isHard));
const failedOne = freeChecks({ answer: 'x', queries: [{ sql: 'SELECT 1', error: 'Illegal mix of collations' }, { sql: 'SELECT 2' }], reruns: [{ text: 'x\n2' }] });
assert.equal(failedOne.issues.some(isHard), false);

// Re-check, 11 Dec 2026: a * over another table brings no score, and IS NULL OR ... THEN NULL leaves the zeros out.
const FILTERED = "r AS (SELECT * FROM raz_assessment_data WHERE comprehension IS NOT NULL)";
assert.ok(!razZeros(`WITH s AS (SELECT * FROM city), ${FILTERED} SELECT s.city_name, AVG(r.comprehension_score) FROM r JOIN s ON s.school_name = r.school_name GROUP BY s.city_name`));
assert.ok(!razZeros(`WITH ${FILTERED} SELECT c.city_name, AVG(r.comprehension_score) FROM r JOIN (SELECT * FROM city) c ON c.school_name = r.school_name GROUP BY c.city_name`));
assert.ok(!razZeros("SELECT grade_name, AVG(CASE WHEN comprehension IS NULL OR attendance = 'A' THEN NULL ELSE comprehension_score END) FROM raz_assessment_data GROUP BY grade_name"));
assert.ok(!razZeros(`WITH ${FILTERED}, s AS (SELECT * FROM r) SELECT AVG(comprehension_score) FROM s`));
// Still flagged: the same chain unfiltered, and the table read straight beside a * over city.
assert.ok(razZeros('WITH r AS (SELECT * FROM raz_assessment_data), s AS (SELECT * FROM r) SELECT AVG(comprehension_score) FROM s'));
assert.ok(razZeros('WITH s AS (SELECT * FROM city) SELECT s.city_name, AVG(r.comprehension_score) FROM raz_assessment_data r JOIN s ON s.school_name = r.school_name GROUP BY s.city_name'));

// Budget's grand-total row left out with a filter on Type, which is blank from April 2026: the whole year goes.
const typeDrops = (sql) => budgetKinds(sql).includes('rule_budget_type_filter');
const SPEND = "SELECT ROUND(SUM(Amount)) FROM expense_new WHERE Account_Grouped LIKE '600000 - DIRECT EXPENSES%'";
assert.ok(typeDrops(`${SPEND} AND Type <> 'Overall Total'`));
assert.ok(typeDrops(`${SPEND} AND e.\`Type\` != 'Overall Total'`.replace('FROM expense_new', 'FROM expense_new e')));
assert.ok(typeDrops(`${SPEND} AND Type NOT IN ('Overall Total')`));
assert.ok(typeDrops(`${SPEND} AND NOT (Type = 'Overall Total')`));
assert.ok(!typeDrops(SPEND)); // no Type filter: the account group already leaves the row out
assert.ok(!typeDrops(`${SPEND} AND (Type IS NULL OR Type <> 'Overall Total')`));
assert.ok(!typeDrops(`${SPEND} AND COALESCE(Type, '') <> 'Overall Total'`));
assert.ok(!typeDrops(`${SPEND} AND NOT (Type <=> 'Overall Total')`));
assert.ok(!typeDrops(`${SPEND} -- AND Type <> 'Overall Total'`)); // a comment is not a filter
// Each filter on its own (re-check, 11 Dec 2026, sql_runs 2245): a NULL-safe join, COALESCE(Type, ...) in the
// select list or Type IS NULL in another part of the query no longer excuses a plain filter.
assert.ok(typeDrops(`${SPEND} AND Type <> 'Overall Total'`.replace('FROM expense_new', 'FROM expense_new e LEFT JOIN gl_account_codes g ON g.name <=> e.GL')));
assert.ok(typeDrops(`${SPEND} AND Type <> 'Overall Total'`.replace('SELECT ', "SELECT COALESCE(Type, 'blank') AS t, ")));
assert.ok(typeDrops(`${SPEND} AND Type <> 'Overall Total' UNION ALL ${SPEND} AND Type IS NULL`));
// Still not flagged: the pair in either order, with a prefix, ISNULL(), NOT IN and NOT LIKE.
assert.ok(!typeDrops(`${SPEND} AND (e.Type <> 'Overall Total' OR e.Type IS NULL)`.replace('FROM expense_new', 'FROM expense_new e')));
assert.ok(!typeDrops(`${SPEND} AND (ISNULL(Type) OR Type NOT IN ('Overall Total'))`));
assert.ok(!typeDrops(`${SPEND} AND (Type IS NULL OR Type NOT LIKE 'Overall%')`));
assert.ok(!kinds(freeChecks({ answer: 'x', database: 'Finance', queries: [{ sql: `${SPEND} AND Type <> 'Overall Total'` }], reruns: [] })).includes('rule_budget_type_filter'));

// Hollow, empty and stopped answers.
assert.ok(kinds(freeChecks({ answer: 'The breakdown is in the table above.', queries: [{ sql: 'SELECT 1' }], reruns: [] })).includes('hollow'));
assert.ok(kinds(freeChecks({ answer: '  ' })).includes('empty'));
assert.ok(kinds(freeChecks({ answer: 'Partial', status: 'stopped' })).includes('stopped'));

console.log('review checks: all checks passed');
