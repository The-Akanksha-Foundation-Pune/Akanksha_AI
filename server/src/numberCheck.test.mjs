// node src/numberCheck.test.mjs — checks the grounding check on small made-up answers.
import assert from 'node:assert/strict';
import { checkNumbers } from './numberCheck.js';

const csv = 'city,students,share\nMumbai,5105,0.343\nNagpur,2061,0.138\nPune,7724,0.519\n[3 rows]';
const miss = (answer, sources = [csv]) => checkNumbers(answer, sources).unmatched.map((u) => u.text);

assert.deepEqual(miss('Pune has 7,724 students, Mumbai 5,105 and Nagpur 2,061.'), []);
assert.deepEqual(miss('Pune is 51.9% of the total, Mumbai 34%.'), []); // fractions as percentages, rounded
assert.deepEqual(miss('In total 14,890 students sat the test.'), ['14,890']); // a sum worked out by hand
assert.deepEqual(miss('Pune has 7,742 students.'), ['7,742']); // a misread figure
assert.deepEqual(miss('MOY 2026-2027 (FY 2027), checked on 9 Dec 2026 at 10:30, over the last 30 days.'), []);
assert.deepEqual(miss('Grades 1 to 8, top 5 schools, fewer than 5 children.'), []);
assert.deepEqual(miss('1. Pune\n2. Mumbai\n## 3 cities'), []);
assert.deepEqual(miss('Run `SELECT COUNT(*) FROM x LIMIT 500`.\n```sql\nSELECT 999\n```'), []);
assert.deepEqual(miss('The budget is ₹118 crore (₹1,179,875,433).', ['amt\n1179875433']), []);
assert.deepEqual(miss('The budget is ₹135 crore.', ['amt\n1179875433']), ['135 crore']);
assert.deepEqual(miss('Comprehension fell by 12.5 points.', ['delta\n-12.5']), []);
assert.deepEqual(miss('Indian style: 1,23,456 children.', ['n\n123456']), []);
assert.deepEqual(miss('Totals were 5,105 and 2,061.', ['Mumbai,5105\nNagpur,2061']), []);
assert.deepEqual(miss('The budget is ₹134.9 crore.', ['crore\n134.90']), []);
assert.deepEqual(miss('Fifteen schools have records.', ['n\n15']), []);
assert.deepEqual(miss('Fifteen schools have records.', ['n\n14']), ['Fifteen']);
{ // a figure written twice counts once, so the note does not say "2 figures … and 1 more"
  const r = checkNumbers('In total 14,890 sat. Again: 14,890 students.', [csv]);
  assert.equal(r.missing, 1);
  assert.equal(r.unmatched.length, 1);
}
console.log('numberCheck: all checks passed');
