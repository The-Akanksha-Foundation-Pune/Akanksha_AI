// node eval/score.test.mjs — checks the number matching and scoring rules in score.js.
import assert from 'node:assert/strict';
import { containsNumber, score } from './score.js';

assert.ok(containsNumber('There are 1,210 staff', 1210));
assert.ok(containsNumber('about 1,23,456 rupees', 123456));
assert.ok(containsNumber('averages 71.4', 71.43));
assert.ok(containsNumber('averages 71', 71.43));
assert.ok(!containsNumber('126 people', 127));
assert.ok(containsNumber('₹134.9 crore', 1349034078));
assert.ok(!containsNumber('₹13.5 crore', 1349034078));
assert.ok(containsNumber('4.2 lakh', 420000));
assert.ok(containsNumber('16.7%', 16.6, 0.15));
assert.ok(!containsNumber('16.7%', 16.6));
assert.ok(!containsNumber('in 2025-2026', 2027));
assert.ok(!containsNumber('in 2025-2026', -2026));

const kase = { expect: { label_column: 'grade', columns: ['avg'] }, uses_tables: ['raz_assessment_data'], avoids_tables: ['full_assessment_data'] };
const rows = [{ grade: 'Grade 1', avg: 71.2 }, { grade: 'Grade 2', avg: 71.4 }];
const good = score(kase, { answer: '| Grade 1 | 71.2 |\n| Grade 2 | 71.4 |', queries: [{ sql: 'SELECT AVG(x) FROM raz_assessment_data' }] }, rows);
assert.equal(good.status, 'pass', JSON.stringify(good.checks));
const swapped = score(kase, { answer: '| Grade 1 | 71.4 |\n| Grade 2 | 71.2 |', queries: [{ sql: 'SELECT 1 FROM raz_assessment_data' }] }, rows);
assert.equal(swapped.status, 'fail');
const wrongTable = score(kase, { answer: '| Grade 1 | 71.2 |\n| Grade 2 | 71.4 |', queries: [{ sql: 'SELECT 1 FROM full_assessment_data' }] }, rows);
assert.equal(wrongTable.status, 'fail');
assert.equal(score({ avoids_tables: ['employees'] }, { answer: 'x', queries: [{ sql: 'SELECT 1 FROM historical_employees' }] }).status, 'pass');
// A soft hyphen or zero-width space inside a value must not hide it (eval run #7: itsupport.pune.1@akank\u00ADsha.org).
const who = { expect: { label_column: 'assigned_to', columns: ['tickets'] } };
const whoRows = [{ assigned_to: 'itsupport.pune.1@akanksha.org', tickets: 20 }];
assert.equal(score(who, { answer: '| itsupport.pune.1@akank\u00ADsha.org | 20 |', queries: [] }, whoRows).status, 'pass');
assert.equal(score(who, { answer: '| itsupport.pune.1@akank\u200Bsha.org | 20 |', queries: [] }, whoRows).status, 'pass');
assert.equal(score(who, { answer: '| itsupport.pune.2@akanksha.org | 20 |', queries: [] }, whoRows).status, 'fail');
console.log('score.js: all checks passed');
