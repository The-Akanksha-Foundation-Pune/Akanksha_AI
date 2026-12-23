// node src/modules/guide/pick.test.mjs
import assert from 'node:assert/strict';
import { TOPICS } from './topics.js';
import { pickTopics, unknownRefs } from './pick.js';

const db = (all, open = all) => ({ all: new Set(all), open: new Set(open) });
const ids = (r) => r.map((t) => t.id);
const WAREHOUSE = ['active_student_data', 'dropout_student_data', 'potential_dropout_student_data', 'student_data_history',
  'student_attendance_data', 'ptm_attendance_data', 'swptm_attendance_data', 'full_assessment_data',
  'student_full_assessment_data', 'raz_assessment_data', 'raz_assessment_comprehension', 'historical_employees', 'city'];

// everything in the warehouse
let r = pickTopics(TOPICS, { AFDW: db(WAREHOUSE) });
assert.deepEqual(ids(r), ['students', 'attendance', 'assessments', 'raz', 'staff']);
assert.ok(!r.find((t) => t.id === 'attendance').points.some((p) => p.includes('2003-04')), 'no Netsuite point without Netsuite');

// two tables only: one topic, and only the lines those tables answer
r = pickTopics(TOPICS, { AFDW: db(WAREHOUSE, ['city', 'raz_assessment_data']), IT_helpdesk: db(['tickets', 'ticket_tat_events', 'sla_settings']) });
assert.deepEqual(ids(r), ['raz', 'it-helpdesk']);
assert.ok(!r[0].points.some((p) => p.includes('kind of comprehension question')));
assert.equal(r[0].examples.length, 2);

// a point whose table is closed goes, the rest of the topic stays
r = pickTopics(TOPICS, { AFDW: db(WAREHOUSE, ['active_student_data']) });
assert.deepEqual(ids(r), ['students']);
assert.equal(r[0].points.length, 2);
assert.equal(r[0].examples.length, 1);

// either-or: parents' meetings from one of two tables
r = pickTopics(TOPICS, { AFDW: db(WAREHOUSE, ['swptm_attendance_data']) });
assert.deepEqual(r[0].points, ['Parents\' attendance at parent-teacher meetings']);
assert.equal(r[0].examples.length, 0);

// a renamed table is ignored, not treated as closed
const t = { IT_helpdesk: db(['tickets']) };
r = pickTopics(TOPICS, t);
assert.equal(r[0].points.length, 3);
assert.deepEqual(unknownRefs(TOPICS, t).sort(), ['IT_helpdesk.sla_settings', 'IT_helpdesk.ticket_tat_events']);

// no access at all
assert.deepEqual(pickTopics(TOPICS, {}), []);

// every topic has an id, points, and well-formed references
for (const topic of TOPICS) {
  assert.ok(topic.id && topic.title && topic.points.length && topic.any.length);
  for (const ref of [...topic.any, ...[...topic.points, ...topic.examples].flatMap((i) => i.needs.flatMap((n) => n.split('|')))]) assert.match(ref, /^\w+\.[\w-]+$/);
}
console.log('guide pick: ok');
