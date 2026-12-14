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
// Second re-check, 11 Dec 2026: a WHEN or IF() test that gives NULL counts only as an OR chain; with AND the zeros
// outside it stay. A copy of the table (raz_assessment_data_backup_...) read with * brings the score too. A long
// chain of WITH tables that name each other is left unjudged instead of taking too long.
assert.ok(razZeros("SELECT AVG(CASE WHEN (comprehension IS NULL OR attendance = 'A') AND grade_name = 'KG' THEN NULL ELSE comprehension_score END) FROM raz_assessment_data"));
assert.ok(razZeros("SELECT AVG(CASE WHEN grade_name = 'KG' AND comprehension IS NULL THEN NULL ELSE comprehension_score END) FROM raz_assessment_data"));
assert.ok(!razZeros("SELECT AVG(IF(comprehension IS NULL OR attendance = 'A', NULL, comprehension_score)) FROM raz_assessment_data"));
assert.ok(!razZeros('SELECT AVG(IF(ISNULL(comprehension), NULL, comprehension_score)) FROM raz_assessment_data'));
assert.ok(!razZeros("SELECT AVG(CASE WHEN comprehension IS NULL OR attendance = 'A' THEN NULL ELSE comprehension_score END) FROM raz_assessment_data"));
assert.ok(razZeros('WITH f AS (SELECT * FROM raz_assessment_data WHERE comprehension IS NOT NULL) SELECT AVG(b.comprehension_score) FROM f JOIN (SELECT * FROM raz_assessment_data_backup_20260910) b ON b.student_id = f.student_id'));
const withChain = Array.from({ length: 40 }, (_, i) => `t${i + 1} AS (SELECT * FROM t${i} a JOIN t${i} b ON a.student_id = b.student_id)`).join(', ');
const started = Date.now();
assert.ok(razZeros(`WITH t0 AS (SELECT * FROM raz_assessment_data), ${withChain} SELECT AVG(comprehension_score) FROM t40`));
assert.ok(Date.now() - started < 2000);
// Third re-check, 11 Dec 2026. WITH tables that each read the two before them are worked out once each (they were
// left unjudged); a WITH table named like the table is not the table; the WHEN and IF() tests are read as words and
// brackets: a NOT IN, NOT LIKE or bracketed AND beside the null test is fine, IS NULL IS FALSE or = 0 turns it round.
const branching = (base) => `WITH t0 AS (${base}), t1 AS (${base}), ${Array.from({ length: 40 }, (_, i) => `t${i + 2} AS (SELECT a.* FROM t${i + 1} a JOIN t${i} b ON b.student_id = a.student_id)`).join(', ')} SELECT AVG(comprehension_score) FROM t41`;
const branchStart = Date.now();
assert.ok(razZeros(branching('SELECT * FROM raz_assessment_data')));
assert.ok(!razZeros(branching('SELECT * FROM raz_assessment_data WHERE comprehension IS NOT NULL')));
assert.ok(razZeros(branching('SELECT * FROM city').replace('FROM t41', 'FROM t41 JOIN raz_assessment_data r ON r.school_name = t41.school_name')));
assert.ok(Date.now() - branchStart < 1000, `branching WITH tables took ${Date.now() - branchStart} ms`);
assert.ok(!razZeros('WITH raz_assessment_data_kg AS (SELECT * FROM raz_assessment_data WHERE comprehension IS NOT NULL) SELECT AVG(comprehension_score) FROM raz_assessment_data_kg'));
assert.ok(razZeros('WITH raz_assessment_data_kg AS (SELECT * FROM raz_assessment_data) SELECT AVG(comprehension_score) FROM raz_assessment_data_kg'));
assert.ok(!razZeros('WITH RECURSIVE r AS (SELECT * FROM raz_assessment_data WHERE comprehension IS NOT NULL UNION ALL SELECT * FROM r WHERE 1 = 0) SELECT AVG(comprehension_score) FROM r'));
for (const when of ["comprehension IS NULL OR level_assessed NOT IN ('AA', 'Not AA')", "level_assessed NOT LIKE 'A%' OR comprehension IS NULL", "comprehension IS NULL OR (attendance = 'A' AND grade_name = 'KG')", "(comprehension IS NULL) OR attendance = 'A'", 'r.comprehension <=> NULL', "comprehension IS NULL OR NOT attendance = 'P'"]) {
  assert.ok(!razZeros(`SELECT AVG(CASE WHEN ${when} THEN NULL ELSE comprehension_score END) FROM raz_assessment_data r`), when);
  assert.ok(!razZeros(`SELECT AVG(IF(${when}, NULL, comprehension_score)) FROM raz_assessment_data r`), when);
}
for (const when of ['comprehension IS NULL IS FALSE', '(comprehension IS NULL) = 0', 'NOT comprehension IS NULL', "NOT (comprehension IS NULL OR attendance = 'A')", "comprehension IS NULL AND attendance = 'A'", 'comprehension IS NULL XOR 1']) {
  assert.ok(razZeros(`SELECT AVG(CASE WHEN ${when} THEN NULL ELSE comprehension_score END) FROM raz_assessment_data`), when);
  assert.ok(razZeros(`SELECT AVG(IF(${when}, NULL, comprehension_score)) FROM raz_assessment_data`), when);
}
assert.ok(razZeros('SELECT AVG(IF(comprehension IS NULL, comprehension_score, NULL)) FROM raz_assessment_data')); // NULL for the assessed
const longIf = `SELECT AVG(IF(comprehension IS NULL OR grade_name IN (${Array(5000).fill("'x'").join(', ')}), NULL, comprehension_score)) FROM raz_assessment_data`;
const ifStart = Date.now();
assert.ok(!razZeros(longIf));
assert.ok(Date.now() - ifStart < 1000, `a long IF() took ${Date.now() - ifStart} ms`);
// Fourth re-check (14 Dec 2026): a not-null test in the AVG no longer passes when the same argument gives the
// unassessed children a value again. What counts is the branch such a row reaches.
for (const avg of [
  'CASE WHEN comprehension IS NOT NULL THEN comprehension_score ELSE 0 END',
  'IF(comprehension IS NOT NULL, comprehension_score, 0)',
  'COALESCE(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END, 0)',
  'IFNULL(IF(comprehension IS NOT NULL, comprehension_score, NULL), 0)',
  'ROUND(COALESCE(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END, 0), 1)',
  'IF(comprehension IS NOT NULL, NULL, comprehension_score)', // the wrong way round
  "CASE WHEN comprehension IS NOT NULL THEN comprehension_score WHEN attendance = 'P' THEN 0 END",
  "CASE WHEN comprehension IS NOT NULL AND attendance = 'P' THEN comprehension_score ELSE 0 END",
  'comprehension_score * (comprehension IS NOT NULL)', // 0 for them, not NULL
  'CASE WHEN 0 BETWEEN 0 AND comprehension IS NOT NULL THEN comprehension_score END', // 0 BETWEEN 0 AND 0 is met
  "CASE attendance WHEN 'P' THEN comprehension_score END",
  'NULLIF(comprehension_score, 0)', // drops real zeros too; the rule asks for comprehension IS NOT NULL
]) assert.ok(razZeros(`SELECT grade, AVG(${avg}) FROM raz_assessment_data GROUP BY grade`), avg);
for (const avg of [
  'CASE WHEN comprehension IS NOT NULL THEN comprehension_score ELSE NULL END',
  'IF(comprehension IS NOT NULL, comprehension_score, NULL)',
  "CASE WHEN r.comprehension IS NOT NULL AND r.attendance = 'P' THEN r.comprehension_score END",
  'CASE WHEN AFDW.r.comprehension IS NOT NULL THEN comprehension_score END',
  'CASE WHEN NOT ISNULL(comprehension) THEN comprehension_score END',
  'CASE WHEN NOT (comprehension IS NULL) THEN comprehension_score END',
  "CASE WHEN comprehension IS NOT NULL THEN CASE WHEN grade_name = 'KG' THEN comprehension_score ELSE comprehension_score + 0 END END",
  'ROUND(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END, 1)',
  'CASE WHEN comprehension IS NOT NULL THEN comprehension_score END * 1.0',
  'DISTINCT CASE WHEN comprehension IS NOT NULL THEN comprehension_score END',
  'CAST(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END AS DECIMAL(6, 2))',
  "CASE comprehension WHEN 'x' THEN comprehension_score END", // NULL never equals 'x'
  "CASE WHEN comprehension <> '' THEN comprehension_score END",
  "CASE WHEN comprehension BETWEEN 'A' AND 'Z' THEN comprehension_score END",
  'COALESCE(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END, NULL)',
  "IF(attendance = 'A' OR ISNULL(comprehension), NULL, comprehension_score)",
]) assert.ok(!razZeros(`SELECT grade, AVG(${avg}) FROM raz_assessment_data r GROUP BY grade`), avg);
assert.ok(!razZeros('SELECT grade, AVG(comprehension_score) FROM raz_assessment_data WHERE NOT ISNULL(comprehension) GROUP BY grade'));
const deepCase = `SELECT AVG(${'CASE WHEN comprehension IS NOT NULL THEN '.repeat(400)}comprehension_score${' END'.repeat(400)}) FROM raz_assessment_data`;
const caseStart = Date.now();
razZeros(deepCase);
razZeros(`SELECT AVG(${Array(3000).fill('comprehension_score').join(' + ')}) FROM raz_assessment_data`);
assert.ok(Date.now() - caseStart < 1000, `deep CASEs and a long sum took ${Date.now() - caseStart} ms`);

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
// Second re-check, 11 Dec 2026: other forms that keep the blank rows (brackets round each side, ||, Type = '' between
// them, NOT (Type = ...) beside IS NULL) are not flagged; the NOT form alone still is.
assert.ok(!typeDrops(`${SPEND} AND (Type IS NULL OR Type = '' OR Type <> 'Overall Total')`));
assert.ok(!typeDrops(`${SPEND} AND ((Type IS NULL) OR (Type <> 'Overall Total'))`));
assert.ok(!typeDrops(`${SPEND} AND (Type IS NULL || Type <> 'Overall Total')`));
assert.ok(!typeDrops(`${SPEND} AND (NOT (Type = 'Overall Total') OR Type IS NULL)`));
assert.ok(typeDrops(`${SPEND} AND (Type = '' OR Type <> 'Overall Total')`)); // '' is not the blank: NULL is
// Third re-check, 11 Dec 2026: a filter laid out over many indented lines is read in a moment (eight lines took 17 s).
const laidOut = (first, last, n = 40) => `${SPEND}\n  AND (\n      ${first}\n${Array.from({ length: n }, (_, i) => `      OR Type = 'Kind ${i}'`).join('\n')}\n      OR ${last}\n  )`;
const layoutStart = Date.now();
assert.ok(!typeDrops(laidOut('Type IS NULL', "Type = 'Kind last'")));
assert.ok(!typeDrops(laidOut('Type IS NULL', "Type <> 'Overall Total'")));
assert.ok(!typeDrops(laidOut("Type <> 'Overall Total'", 'ISNULL(Type)')));
assert.ok(typeDrops(laidOut("Type = 'Kind first'", "Type <> 'Overall Total'")));
assert.ok(typeDrops(laidOut('(Type IS NULL', "Type = 'x') AND (Type <> 'Overall Total'")));
assert.ok(Date.now() - layoutStart < 1000, `laid-out filters took ${Date.now() - layoutStart} ms`);

// Hollow, empty and stopped answers.
assert.ok(kinds(freeChecks({ answer: 'The breakdown is in the table above.', queries: [{ sql: 'SELECT 1' }], reruns: [] })).includes('hollow'));
assert.ok(kinds(freeChecks({ answer: '  ' })).includes('empty'));
assert.ok(kinds(freeChecks({ answer: 'Partial', status: 'stopped' })).includes('stopped'));

console.log('review checks: all checks passed');
