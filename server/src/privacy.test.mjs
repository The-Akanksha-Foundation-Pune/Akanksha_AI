// node src/privacy.test.mjs — the private-data backstops that need no database: bank numbers masked in Budget
// results (schema.js), and printed pay tables held back unless their query writes 'fewer than 5' (access.js, sql module).
import assert from 'node:assert/strict';
import { maskBudgetRows } from './schema.js';
import { groupedOnly, groupedColumnsIn, smallGroupGuardMissing } from './access.js';
// The sql module loads the auth module, which warns when JWT_SECRET is unset; that does not matter here.
const { enforceGroupedOnly, unprintedTableNote } = await import('./modules/sql/index.js');

// ---- Bank numbers in Budget results ----
// Made-up numbers, of the lengths seen in Budget's account names on 11 Dec 2026 (7, 8, 10, 11, 14 and 17 digits).
// KNOWN stands for the list budgetAccountNumbers reads from the account names; null is a list that could not be read.
const N14 = '50200012345678', FD7 = '1234567', FD8 = '87654321';
const KNOWN = new Set([N14, FD7, FD8, '1234509876', '12345678901234567', '123456789012']);
const TEXT = 224, BINARY = 63, BIGINT = 8, DOUBLE = 5, NEWDECIMAL = 246, JSON_TYPE = 245;
const cell = (v, field = { name: 'a', orgName: 'a', characterSet: TEXT }, known = KNOWN) => maskBudgetRows([{ [field.name]: v }], [field], known)[0][field.name];
// Text: the known numbers wherever they are, and (as before) every run of 9 to 18 digits in text with a letter in it.
assert.equal(cell(`100200 - CASH & BANK : 100210 - Local Bank : 100211 - HDFC Pune A/C No : ${N14}`),
  '100200 - CASH & BANK : 100210 - Local Bank : 100211 - HDFC Pune A/C No : xxxx5678'); // the 6-digit codes stay
assert.equal(cell('Kotak Mahindra Bank A/C No : 1234509876'), 'Kotak Mahindra Bank A/C No : xxxx9876');
assert.equal(cell(`HDFC Bank Ltd- ${N14}(FC) (28/03/25)`), 'HDFC Bank Ltd- xxxx5678(FC) (28/03/25)');
assert.equal(cell(`HDFC BANK LTD-${N14}-30/04/2025`), 'HDFC BANK LTD-xxxx5678-30/04/2025');
assert.equal(cell('SBI FD No. 12345678901 and 10987654321'), 'SBI FD No. xxxx8901 and xxxx4321'); // unknown but with letters
assert.equal(cell('AFJVS000012345678'), 'AFJVSxxxx5678'); // digits stuck to letters
assert.equal(cell(`खाता ${N14}`), 'खाता xxxx5678'); // letters of any script count
// The deposit numbers of 7 and 8 digits (review, 11 Dec 2026: 102 fixed-deposit ledgers came back whole).
assert.equal(cell(`HDFC PD/${FD7} - MD - 28/03/2025`), 'HDFC PD/xxxx4567 - MD - 28/03/2025');
assert.equal(cell(`BM/${FD8}`), 'BM/xxxx4321');
// Cut out of the name: the number alone, as SUBSTRING_INDEX(Account_Grouped, ' : ', -1) or REGEXP_SUBSTR gives it.
assert.equal(cell(N14, { name: 'acct', orgName: '', characterSet: TEXT }), 'xxxx5678');
assert.equal(cell(`${FD7} - MD - 28/03/2025`, { name: 'x', orgName: '', characterSet: TEXT }), 'xxxx4567 - MD - 28/03/2025');
assert.equal(cell(`100211,${N14}`, { name: 'g', orgName: '', characterSet: TEXT }), '100211,xxxx5678'); // GROUP_CONCAT
// Turned into a number: CAST(... AS UNSIGNED) is a BIGINT, "+ 0" a DOUBLE.
assert.equal(cell(Number(N14), { name: 'v', orgName: '', characterSet: BINARY, columnType: BIGINT }), 'xxxx5678');
assert.equal(cell(Number(FD7), { name: 'v', orgName: '', characterSet: BINARY, columnType: DOUBLE }), 'xxxx4567');
// Leading zeros: an account number stored as 0012345678901 comes back as 12345678901 once cast (5 of 40 in a live
// check on 11 Dec 2026, before numbers were compared without their leading zeros).
const ZERO_LED = new Set(['0012345678901', '0123456', '012345678901234567']);
const num = (v, type = BIGINT) => cell(v, { name: 'v', orgName: '', characterSet: BINARY, columnType: type }, ZERO_LED);
assert.equal(num(12345678901), 'xxxx8901');
assert.equal(num(12345678901, DOUBLE), 'xxxx8901');
assert.equal(num(-12345678901), 'xxxx8901');
assert.equal(num(123456), 'xxxx3456'); // six digits once the zero is gone
assert.equal(num(12345678901234567), 'xxxx4567'); // past 2^53: compared as rounded, shown with the stored digits
assert.equal(num(98765432109), 98765432109); // not on the list
assert.equal(num('12345678901'), 'xxxx8901'); // a big number sent as text
assert.equal(cell('12345678901', { name: 'x', orgName: '', characterSet: TEXT }, ZERO_LED), 'xxxx8901'); // CAST(... AS CHAR)
assert.equal(cell('Ref 0012345678901', { name: 'x', orgName: '', characterSet: TEXT }, ZERO_LED), 'Ref xxxx8901');
// In JSON (JSON_ARRAYAGG, JSON_OBJECTAGG): values and keys, text and numbers.
assert.deepEqual(cell([`HDFC A/C ${N14}`, Number(N14), { [N14]: 5 }], { name: 'j', orgName: '', characterSet: TEXT, columnType: JSON_TYPE }),
  ['HDFC A/C xxxx5678', 'xxxx5678', { xxxx5678: 5 }]);
// Re-check, 11 Dec 2026: JSON from a result MySQL builds first (DISTINCT JSON_OBJECT, a CTE with JSON_ARRAYAGG) comes
// with the binary character set and is still parsed; CAST(... AS DECIMAL(20,0)) of a number cut from a name is a
// DECIMAL; CAST(... AS BINARY) is a Buffer. All three came back whole.
assert.deepEqual(cell({ acct: `HDFC A/C ${N14}`, n: Number(FD8) }, { name: 'j', orgName: '', characterSet: BINARY, columnType: JSON_TYPE }),
  { acct: 'HDFC A/C xxxx5678', n: 'xxxx4321' });
assert.deepEqual(cell([N14], { name: 'j', orgName: '', characterSet: BINARY, columnType: JSON_TYPE }), ['xxxx5678']);
assert.equal(cell(N14, { name: 'd', orgName: '', characterSet: BINARY, columnType: NEWDECIMAL }), 'xxxx5678');
assert.equal(cell('12345678901', { name: 'd', orgName: '', characterSet: BINARY, columnType: NEWDECIMAL }, ZERO_LED), 'xxxx8901');
assert.equal(cell(Buffer.from(`HDFC A/C ${N14}`), { name: 'b', orgName: '', characterSet: BINARY, columnType: 253 }), 'HDFC A/C xxxx5678');
const bits = Buffer.from([1]);
assert.equal(cell(bits, { name: 'flag', orgName: 'flag', characterSet: BINARY, columnType: 16 }), bits); // nothing to mask: the Buffer itself
// Left alone: digits that are not account numbers (voucher numbers, counts, years), amounts, dates, empty cells.
assert.equal(cell('123456789', { name: 'Voucher_Document_Number', orgName: 'Voucher_Document_Number', characterSet: TEXT }), '123456789');
assert.equal(cell('Voucher 12345678'), 'Voucher 12345678');
assert.equal(cell('Ref 1234567890123456789'), 'Ref 1234567890123456789'); // over 18 digits
assert.equal(cell(244801, { name: 'n', orgName: '', characterSet: BINARY, columnType: BIGINT }), 244801);
assert.equal(cell(987654321, { name: 'n', orgName: '', characterSet: BINARY, columnType: BIGINT }), 987654321); // not on the list
assert.equal(cell(N14 + '.00', { name: 'amount', orgName: 'Amount', characterSet: BINARY, columnType: NEWDECIMAL }), N14 + '.00'); // DECIMAL
assert.equal(cell('1349034078.50', { name: 'total', orgName: '', characterSet: BINARY, columnType: NEWDECIMAL }), '1349034078.50');
assert.equal(cell(null), null);
const day = new Date('2026-04-01T00:00:00Z');
assert.equal(cell(day, { name: 'd', orgName: 'Voucher_Date', characterSet: BINARY, columnType: 12 }), day);
// Digits alone in a text column named for an account are masked whether listed or not (gl_account_codes.account_number
// holds a bank or card number on four inactive ledgers), under an alias as well; the six-digit ledger codes are not.
const fields = [
  { name: 'account_number', orgName: 'account_number', characterSet: TEXT },
  { name: 'code', orgName: 'account_number', characterSet: TEXT },
  { name: 'GROUP_CONCAT(account_number)', orgName: '', characterSet: TEXT },
  { name: 'name', orgName: 'name', characterSet: TEXT },
  { name: 'account_total', orgName: '', characterSet: BINARY, columnType: NEWDECIMAL },
];
const [masked] = maskBudgetRows([{
  account_number: '999999999012', code: '100202', 'GROUP_CONCAT(account_number)': '100202,123456789,181534',
  name: 'SBI Merchant Card', account_total: '1349034078.50',
}], fields, KNOWN);
assert.deepEqual(masked, {
  account_number: 'xxxx9012', code: '100202', 'GROUP_CONCAT(account_number)': '100202,xxxx6789,181534',
  name: 'SBI Merchant Card', account_total: '1349034078.50',
});
// The edges of the letter rule: 9 and 18 digits are masked, 8 and 19 are not.
assert.equal(cell('A/C 123456789'), 'A/C xxxx6789');
assert.equal(cell('A/C 123456789012345678'), 'A/C xxxx5678');
assert.equal(cell('A/C 12345678'), 'A/C 12345678');
// No list (it could not be read): every run of 9 to 18 digits in text, letters or not, and every whole number that
// long; no fields: the same, cell by cell.
assert.equal(cell('123456789012', undefined, null), 'xxxx9012');
assert.equal(cell(Number(N14), { name: 'v', orgName: '', characterSet: BINARY, columnType: BIGINT }, null), 'xxxx5678');
assert.equal(cell(FD7, undefined, null), FD7); // the short deposit numbers need the list
assert.deepEqual(maskBudgetRows([{ a: `HDFC A/C ${N14}`, b: N14 }]), [{ a: 'HDFC A/C xxxx5678', b: 'xxxx5678' }]);
assert.deepEqual(maskBudgetRows([{ a: N14 }], [], new Set()), [{ a: 'xxxx5678' }]); // an empty list counts as none

// ---- Printed pay tables (consultant_mgmt) ----
const pay = groupedOnly('consultant_mgmt');
const join = "FROM consultant_invoices i JOIN consultant_engagements e ON e.id = i.engagement_id WHERE i.status = 'APPROVED' GROUP BY e.cost_centre";
const unguarded = `SELECT e.cost_centre, ROUND(SUM(i.total_amount)) AS invoiced ${join}`;
const guarded = `SELECT e.cost_centre, COUNT(DISTINCT i.employee_code) AS consultants, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END AS invoiced ${join}`;
assert.deepEqual(groupedColumnsIn(pay, 'SELECT SUM(TOTAL_AMOUNT), AVG(r.rate_amount), total_amount_note FROM x').map((h) => h.c), ['total_amount', 'rate_amount']);
assert.equal(smallGroupGuardMissing('consultant_mgmt', unguarded)?.column, 'total_amount');
assert.equal(smallGroupGuardMissing('consultant_mgmt_test', unguarded)?.column, 'total_amount');
assert.equal(smallGroupGuardMissing('consultant_mgmt', guarded), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', guarded.replace("'fewer than 5'", '"Fewer than 5 consultants"')), null);
assert.ok(smallGroupGuardMissing('consultant_mgmt', guarded.replace("'fewer than 5'", "'fewer than 50'"))); // not the rule
assert.ok(smallGroupGuardMissing('consultant_mgmt', guarded.replace("'fewer than 5'", "'n/a'")));
assert.equal(smallGroupGuardMissing('consultant_mgmt', 'SELECT cost_centre, COUNT(*) FROM consultant_engagements GROUP BY cost_centre'), null); // no pay column
assert.equal(smallGroupGuardMissing('AFDW', unguarded), null); // no pay rule there
// Not a guard (review, 11 Dec 2026): the literal is not enough on its own.
// (a) counting invoices, not consultants: 25 cost centres with fewer than 5 consultants have 5 or more invoices;
assert.ok(smallGroupGuardMissing('consultant_mgmt', guarded.replaceAll('COUNT(DISTINCT i.employee_code) < 5', 'COUNT(*) < 5')));
// (b) a guarded total beside an unguarded average;
assert.equal(smallGroupGuardMissing('consultant_mgmt', guarded.replace(' AS invoiced', ' AS invoiced, ROUND(AVG(i.total_amount)) AS avg_invoice'))?.column, 'total_amount');
// (c) the words only in a comment, (d) only in another column's text, (e) an unguarded figure used to sort.
assert.ok(smallGroupGuardMissing('consultant_mgmt', `${unguarded} -- CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' END`));
assert.ok(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, 'fewer than 5' AS note, ROUND(SUM(i.total_amount)) AS invoiced ${join}`));
assert.ok(smallGroupGuardMissing('consultant_mgmt', `${guarded} ORDER BY SUM(i.total_amount) DESC`));
// (f) a guard the wrong way round, (g) a figure for the small groups, (h) a second WHEN that small groups reach,
// (i) a guard nested inside an unguarded CASE.
assert.ok(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) >= 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END AS v ${join}`));
assert.ok(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN ROUND(SUM(i.total_amount)) ELSE 'fewer than 5' END AS v ${join}`));
assert.ok(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) >= 5 THEN ROUND(SUM(i.total_amount)) WHEN COUNT(*) > 2 THEN 0 + SUM(i.total_amount) ELSE 'fewer than 5' END AS v ${join}`));
assert.ok(smallGroupGuardMissing('consultant_mgmt', `SELECT CASE WHEN e.cost_centre = 'A' THEN SUM(i.total_amount) ELSE CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE SUM(i.total_amount) END END AS v ${join}`));
// (j) a figure over part of the group inside the aggregate, guard or not: a column per month or status.
for (const part of ['SUM(CASE WHEN MONTH(i.invoice_date) = 4 THEN i.total_amount END)', "SUM(IF(i.status = 'PAID', i.total_amount, 0))", 'SUM(i.total_amount * (MONTH(i.invoice_date) = 4))']) {
  const miss = smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(${part}) END AS april ${join}`);
  assert.equal(miss?.conditional, true, part);
}
// A guard: the other way round with >= 5 first, the same guard over a whole month written long (GROUP BY both),
// IFNULL inside the sum, a sort on the guarded column, backticks and capitals, a bracket inside a string.
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) >= 5 THEN ROUND(SUM(i.total_amount)) ELSE 'fewer than 5' END AS invoiced ${join}`), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, MONTH(i.invoice_date) m, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END AS v ${join}, MONTH(i.invoice_date)`), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(IFNULL(i.total_amount, 0))) END AS v ${join}`), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `${guarded} ORDER BY invoiced + 0 DESC`), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, case when count(distinct \`i\`.\`employee_code\`) < 5 then 'Fewer than 5' else round(sum(\`i\`.\`total_amount\`)) end AS invoiced ${join}`), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, ')' AS x, ${guarded.slice('SELECT e.cost_centre, '.length)}`), null);
// Not a guard: compared with 50, not 5.
assert.ok(smallGroupGuardMissing('consultant_mgmt', guarded.replaceAll('< 5 THEN', '< 50 THEN')));
// Re-check, 11 Dec 2026: the guard must count the consultants the amount belongs to. From consultant_engagements
// LEFT JOIN the invoices, COUNT(DISTINCT e.employee_code) counts every engaged consultant while the sum covers only
// those who invoiced (11 of 14 such figures were for 1 to 4 people). Held back: another table's count, a bare count
// and amount in a join (comma or STRAIGHT_JOIN included), a prefix that differs only in case (aliases are
// case-sensitive here), and an amount in a subquery inside the guard, which can pick any rows.
const leftJoin = "FROM consultant_engagements e LEFT JOIN consultant_invoices i ON i.engagement_id = e.id AND i.status = 'APPROVED' GROUP BY e.cost_centre";
const byCount = (count, amount = 'i.total_amount', from = leftJoin) => `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT ${count}) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(${amount})) END AS invoiced ${from}`;
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('e.employee_code'))?.counted, 'e');
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount'))?.counted, '');
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('I.employee_code'))?.counted, 'I');
assert.ok(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount', 'FROM consultant_invoices i, consultant_engagements e WHERE e.id = i.engagement_id GROUP BY e.cost_centre')));
assert.ok(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount', 'FROM consultant_invoices i STRAIGHT_JOIN consultant_engagements e ON e.id = i.engagement_id GROUP BY e.cost_centre')));
assert.ok(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE (SELECT SUM(x.total_amount) FROM consultant_invoices x WHERE x.invoice_date = '2026-04-03') END AS v ${join}`));
// Printed: the amount's own table counted, with the same prefix (in the LEFT JOIN too), or a level that reads one
// table, bare or with a prefix on one side, a CTE included.
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('i.employee_code')), null);
const oneTable = "FROM consultant_invoices i WHERE i.status = 'APPROVED' GROUP BY i.period";
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount', oneTable).replace('e.cost_centre', 'i.period')), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'i.total_amount', oneTable).replace('e.cost_centre', 'i.period')), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `WITH t AS (${byCount('employee_code', 'total_amount', oneTable).replace('e.cost_centre', 'i.period')}) SELECT period, invoiced FROM t ORDER BY period`), null);
// The pay lock accepts both (it checks how amounts are read, not group sizes) and still refuses one person's pay.
assert.doesNotThrow(() => enforceGroupedOnly(pay, guarded));
assert.doesNotThrow(() => enforceGroupedOnly(pay, unguarded));
assert.throws(() => enforceGroupedOnly(pay, 'SELECT employee_code, SUM(total_amount) FROM consultant_invoices GROUP BY employee_code'), /never for one person/);
// Review, 11 Dec 2026: a bracket in a string no longer makes a bare amount look aggregated, and a window function
// (a figure on every row) is refused.
assert.throws(() => enforceGroupedOnly(pay, "SELECT 'SUM(' AS x, i.total_amount FROM consultant_invoices i"), /only inside SUM/);
assert.throws(() => enforceGroupedOnly(pay, 'SELECT i.invoice_date, SUM(i.total_amount) OVER (ORDER BY i.invoice_date) FROM consultant_invoices i'), /Window functions/);
// The note given instead of the table: its example guard, put in the query, passes both checks. It keeps the
// query's table prefix, since employee_code alone is ambiguous when two consultant tables are joined.
const ctx = { database: 'consultant_mgmt', user: null };
const note = await unprintedTableNote(ctx, unguarded);
assert.match(note, /not printed/);
const example = note.match(/CASE WHEN .*? END/)[0];
assert.equal(example, "CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END");
const rerun = `SELECT e.cost_centre, ${example} AS invoiced ${join}`;
assert.equal(smallGroupGuardMissing('consultant_mgmt', rerun), null);
assert.doesNotThrow(() => enforceGroupedOnly(pay, rerun));
assert.equal(await unprintedTableNote(ctx, guarded), null);
assert.match(await unprintedTableNote(ctx, 'SELECT e.cost_centre, AVG(r.rate_amount) FROM consultant_engagement_rates r JOIN consultant_engagements e ON e.id = r.engagement_id GROUP BY e.cost_centre'),
  /COUNT\(DISTINCT r\.employee_code\) < 5 THEN 'fewer than 5' ELSE ROUND\(AVG\(r\.rate_amount\)\) END/);
assert.match(await unprintedTableNote(ctx, 'SELECT e.cost_centre, SUM(`i`.`total_amount`) FROM consultant_invoices `i` JOIN consultant_engagements e ON e.id = `i`.engagement_id GROUP BY e.cost_centre'),
  /COUNT\(DISTINCT i\.employee_code\).*ROUND\(SUM\(i\.total_amount\)\)/);
assert.match(await unprintedTableNote(ctx, 'SELECT period, SUM(amount_payable) FROM consultant_work_reports GROUP BY period'),
  /COUNT\(DISTINCT employee_code\) < 5 THEN 'fewer than 5' ELSE ROUND\(SUM\(amount_payable\)\) END/);
assert.equal(await unprintedTableNote({ database: 'AFDW', user: null }, unguarded), null);
// A guard that counts another table: the note says to count the amount's own table, and its example passes.
const wrongCount = await unprintedTableNote(ctx, byCount('e.employee_code'));
assert.match(wrongCount, /must count the consultants who have these amounts/);
assert.match(wrongCount, /\(e\.employee_code\)/);
const fixed = wrongCount.match(/CASE WHEN .*? END/)[0];
assert.equal(fixed, "CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END");
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, ${fixed} AS invoiced ${leftJoin}`), null);
assert.match(await unprintedTableNote(ctx, byCount('employee_code', 'total_amount')), /with i the alias of the table the amount comes from/);
// The note says how to sort, and for a figure over part of a group, how to write the table instead.
assert.match(note, /ORDER BY <its column name> \+ 0 DESC/);
const partNote = await unprintedTableNote(ctx, `SELECT e.cost_centre, ROUND(SUM(CASE WHEN MONTH(i.invoice_date) = 4 THEN i.total_amount END)) AS april ${join}`);
assert.match(partNote, /over part of each group/);
assert.match(partNote, /write the table long/);
// The join hint looks at the FROM part only, not at a comma in GROUP BY.
assert.doesNotMatch(await unprintedTableNote(ctx, 'SELECT period, status, SUM(amount_payable) FROM consultant_work_reports GROUP BY period, status'), /In a join/);
assert.match(await unprintedTableNote(ctx, 'SELECT e.cost_centre, SUM(total_amount) FROM consultant_invoices, consultant_engagements e WHERE e.id = engagement_id GROUP BY e.cost_centre'), /In a join/);
console.log('privacy: all checks passed');
// Importing the sql module starts a read of the approved rules (rules.js); with a database reachable its open
// connection would keep this process alive (it hung CI until the step's env left AI_DB_NAME empty).
process.exit(0);
