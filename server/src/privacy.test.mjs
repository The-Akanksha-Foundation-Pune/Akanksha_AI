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
// Second re-check, 11 Dec 2026: a DECIMAL with decimals (CAST(... AS DECIMAL(20,2)), AVG(), "* 1.0") is text such as
// "<number>.00", and came back whole; so did a deposit number stored with a leading zero, cast to DECIMAL(20,0) (six
// digits), and a number written with commas by FORMAT().
const dec = (v, known = KNOWN) => cell(v, { name: 'd', orgName: '', characterSet: BINARY, columnType: NEWDECIMAL }, known);
assert.equal(dec(N14 + '.00'), 'xxxx5678');
assert.equal(dec(N14 + '.0000'), 'xxxx5678');
assert.equal(dec(`-${FD7}.0`), 'xxxx4567');
assert.equal(dec('123456', ZERO_LED), 'xxxx3456'); // the zero dropped: shown with the stored digits
assert.equal(dec('123456.00', ZERO_LED), 'xxxx3456');
assert.equal(dec(N14 + '.50'), N14 + '.50'); // a real fraction is not an account number
assert.equal(cell('12,345,678', undefined, new Set(['12345678'])), 'xxxx5678'); // FORMAT(n, 0)
assert.equal(cell('1,23,45,678.00', undefined, new Set(['12345678'])), 'xxxx5678'); // FORMAT(n, 2, 'en_IN')
assert.equal(cell('50,200,012,345,678'), 'xxxx5678');
assert.equal(cell('Total 12,345,679'), 'Total 12,345,679'); // not on the list
assert.equal(cell('1,23,456', undefined, ZERO_LED), 'xxxx3456'); // the zero-free six digits, grouped
assert.equal(cell('123456', undefined, ZERO_LED), 'xxxx3456'); // CAST(CAST(... AS UNSIGNED) AS CHAR)
assert.equal(cell('Ledger 123456', undefined, ZERO_LED), 'Ledger 123456'); // six digits inside text: a ledger code
// Third re-check, 11 Dec 2026: a comma or full stop beside a grouped number ended the match (a GROUP_CONCAT list,
// "Rs." or "No." before it), and locales group with full stops, apostrophes, spaces or a NUL (bg_BG).
assert.equal(cell('87,654,321, 12,34,567'), 'xxxx4321, xxxx4567'); // GROUP_CONCAT(FORMAT(n, 0) SEPARATOR ', ')
assert.equal(cell('87,654,321,12,34,567'), 'xxxx4321,xxxx4567'); // the default separator: one run of groups
assert.equal(cell('87,654,321.00,12,34,567.00'), 'xxxx4321,xxxx4567');
assert.equal(cell('5,000,87,654,321'), '5,000,xxxx4321'); // an amount, then the number
assert.equal(cell('Rs.8,76,54,321'), 'Rs.xxxx4321');
assert.equal(cell('A/C No.87,654,321'), 'A/C No.xxxx4321');
assert.equal(cell('87,654,321, HDFC'), 'xxxx4321, HDFC');
assert.equal(cell('87.654.321'), 'xxxx4321'); // de_DE
assert.equal(cell('87.654.321,00'), 'xxxx4321');
assert.equal(cell("87'654'321.00"), 'xxxx4321'); // de_CH
assert.equal(cell("87'654'321,00"), 'xxxx4321'); // it_CH
assert.equal(cell('87 654 321,00'), 'xxxx4321'); // cs_CZ, fi_FI
assert.equal(cell('87\u00a0654\u00a0321'), 'xxxx4321');
assert.equal(cell('87\u0000654\u0000321,00'), 'xxxx4321'); // bg_BG
assert.equal(cell('50.200.012.345.678,00'), 'xxxx5678');
assert.equal(cell('87,654,321.50'), 'xxxx4321.50'); // a figure whose whole part is the number
assert.equal(cell('1.23.456', undefined, ZERO_LED), 'xxxx3456');
assert.equal(cell('123456.00', undefined, ZERO_LED), 'xxxx3456'); // CAST(CAST(... AS UNSIGNED) AS DECIMAL(10,2))
assert.equal(cell('123456,00', undefined, ZERO_LED), 'xxxx3456');
// Left alone: numbers not on the list, groupings that are not FORMAT's, and amounts.
for (const plain of ['87,654,322', '8,765,4321', '87;654;321', '87654,321', '1,234.50', '12,34,56,78', '100200 - CASH : 100210', '2026-12-11 10:15:00']) {
  assert.equal(cell(plain), plain, plain);
}
// A longer figure whose first groups are a listed number is masked there too: it cannot be told from a list joined
// with the same separator ("87,654,321,500,000"), and hiding part of a figure is the lesser harm. None of 950,913
// Budget figures (every value, and every total by a text column, in nine formats) was touched on 11 Dec 2026.
assert.equal(cell('Total 1 234 567 890,50'), 'Total xxxx4567 890,50');
assert.equal(cell('87,654,321,500,000'), 'xxxx4321,500,000');
// Many groups in one run stay quick.
const longRun = Array(20000).fill('123').join(',');
const runStart = Date.now();
assert.equal(cell(longRun), longRun);
assert.ok(Date.now() - runStart < 1000, `a long run took ${Date.now() - runStart} ms`);
// Fourth re-check, 14 Dec 2026: a listed number run together with other digits (REGEXP_REPLACE(name, '[^0-9]', '')
// over "100200 - CASH : 100210 - HDFC A/C <number>") came back whole. Inside a run of 13 or more digits, longer than
// any Budget amount, it is masked; a shorter run is a figure and is left alone, and so is a long run with no listed
// number in it.
assert.equal(cell(`100200100210${N14}`), '100200100210xxxx5678');
assert.equal(cell(`${N14}20261211`), 'xxxx567820261211');
assert.equal(cell(`100210${FD7}`), '100210xxxx4567');
assert.equal(cell(`100210${FD7}${FD8}`), '100210xxxx4321'); // two side by side: one mask
assert.equal(cell(`9${FD7}`), `9${FD7}`); // 8 digits: a figure
assert.equal(cell(`12${FD7}`), `12${FD7}`); // a 7-digit number inside 9 to 12 digits: can be an amount
// A listed number stored with a leading zero is looked for as stored too: 0123456 is 6 digits without its zero.
assert.equal(cell('100210' + '0123456', undefined, ZERO_LED), '100210xxxx3456');
assert.equal(cell('100200100210' + '0123456' + '28032025', undefined, ZERO_LED), '100200100210xxxx345628032025');
assert.equal(cell('99' + '0123456' + '7', undefined, ZERO_LED), '99' + '0123456' + '7'); // 10 digits: could be an amount
// A float with an exponent (a total that should be 0, cast to text) has no letter beside its digits.
for (const f of ['1.4551915228366852e-11', '-3.7252902984619141E-9', '2.3283064365386963e+05']) assert.equal(cell(f), f);
assert.equal(cell('A/C 123456789012 1e5'), 'A/C xxxx9012 1e5'); // a real letter still counts
assert.equal(cell('1234509876' + '3'), 'xxxx98763'); // a 10-digit number (and longer) inside any longer run
assert.equal(cell('20261211101500123'), '20261211101500123');
assert.equal(cell('9'.repeat(250)), 'xxxx9999');
assert.equal(cell(`100200100210${N14}`, undefined, null), 'xxxx5678'); // no list: the run is masked whole
const joinedStart = Date.now();
assert.equal(cell(Array(2000).fill(`x 100200100210${N14}`).join(' ')).match(/xxxx5678/g).length, 2000);
assert.ok(Date.now() - joinedStart < 1000, `joined runs took ${Date.now() - joinedStart} ms`);
const bits = Buffer.from([1]);
assert.equal(cell(bits, { name: 'flag', orgName: 'flag', characterSet: BINARY, columnType: 16 }), bits); // nothing to mask: the Buffer itself
// Left alone: digits that are not account numbers (voucher numbers, counts, years), amounts, dates, empty cells.
assert.equal(cell('123456789', { name: 'Voucher_Document_Number', orgName: 'Voucher_Document_Number', characterSet: TEXT }), '123456789');
assert.equal(cell('Voucher 12345678'), 'Voucher 12345678');
assert.equal(cell('Ref 1112223334445556667'), 'Ref 1112223334445556667'); // over 18 digits, no listed number inside
assert.equal(cell('Ref 1234567890123456789'), 'Ref xxxx456789'); // these made-up digits hold two listed numbers
assert.equal(cell(244801, { name: 'n', orgName: '', characterSet: BINARY, columnType: BIGINT }), 244801);
assert.equal(cell(987654321, { name: 'n', orgName: '', characterSet: BINARY, columnType: BIGINT }), 987654321); // not on the list
assert.equal(cell('1349034078.50', { name: 'total', orgName: '', characterSet: BINARY, columnType: NEWDECIMAL }), '1349034078.50');
assert.equal(cell('1349034078.00', { name: 'total', orgName: '', characterSet: BINARY, columnType: NEWDECIMAL }), '1349034078.00'); // not on the list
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
const join = "FROM consultant_invoices i JOIN consultant_engagements e ON e.id = i.engagement_id WHERE i.status = 'APPROVED' AND i.total_amount IS NOT NULL GROUP BY e.cost_centre";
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
// and amount in a join without the schema to tell their tables (comma or STRAIGHT_JOIN included), a prefix that
// differs only in case (aliases are case-sensitive here), and an amount in a subquery inside the guard, which can
// pick any rows.
const leftJoin = "FROM consultant_engagements e LEFT JOIN consultant_invoices i ON i.engagement_id = e.id AND i.status = 'APPROVED' WHERE i.total_amount IS NOT NULL GROUP BY e.cost_centre";
const byCount = (count, amount = 'i.total_amount', from = leftJoin) => `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT ${count}) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(${amount})) END AS invoiced ${from}`;
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('e.employee_code'))?.counted, 'e');
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('e.employee_code'))?.why, 'other');
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount'))?.why, 'unclear');
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('I.employee_code'))?.counted, 'I');
assert.ok(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount', 'FROM consultant_invoices i, consultant_engagements e WHERE e.id = i.engagement_id GROUP BY e.cost_centre')));
assert.ok(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount', 'FROM consultant_invoices i STRAIGHT_JOIN consultant_engagements e ON e.id = i.engagement_id GROUP BY e.cost_centre')));
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE (SELECT SUM(x.total_amount) FROM consultant_invoices x WHERE x.invoice_date = '2026-04-03') END AS v ${join}`)?.why, 'subquery');
// Printed: the amount's own table counted, with the same prefix (in the LEFT JOIN too), or a level that reads one
// table, bare or with a prefix on one side, a CTE included.
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('i.employee_code')), null);
const oneTable = "FROM consultant_invoices i WHERE i.status = 'APPROVED' AND total_amount IS NOT NULL GROUP BY i.period";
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
const noSchema = { columnInfo: async () => ({}) }; // as when the schema cannot be read: every amount may be empty
const unprinted = (sql, opts = noSchema) => unprintedTableNote(ctx, sql, opts);
const note = await unprinted(unguarded);
assert.match(note, /not printed/);
const example = note.match(/CASE WHEN .*? END/)[0];
assert.equal(example, "CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END");
const rerun = `SELECT e.cost_centre, ${example} AS invoiced ${join}`;
assert.equal(smallGroupGuardMissing('consultant_mgmt', rerun), null);
assert.doesNotThrow(() => enforceGroupedOnly(pay, rerun));
assert.equal(await unprinted(guarded), null);
assert.match(await unprinted('SELECT e.cost_centre, AVG(r.rate_amount) FROM consultant_engagement_rates r JOIN consultant_engagements e ON e.id = r.engagement_id GROUP BY e.cost_centre'),
  /COUNT\(DISTINCT r\.employee_code\) < 5 THEN 'fewer than 5' ELSE ROUND\(AVG\(r\.rate_amount\)\) END/);
assert.match(await unprinted('SELECT e.cost_centre, SUM(`i`.`total_amount`) FROM consultant_invoices `i` JOIN consultant_engagements e ON e.id = `i`.engagement_id GROUP BY e.cost_centre'),
  /COUNT\(DISTINCT i\.employee_code\).*ROUND\(SUM\(i\.total_amount\)\)/);
assert.match(await unprinted('SELECT period, SUM(amount_payable) FROM consultant_work_reports GROUP BY period'),
  /COUNT\(DISTINCT employee_code\) < 5 THEN 'fewer than 5' ELSE ROUND\(SUM\(amount_payable\)\) END/);
assert.equal(await unprintedTableNote({ database: 'AFDW', user: null }, unguarded, noSchema), null);
// A guard that counts another table: the note says to count the amount's own table, and its example passes.
const wrongCount = await unprinted(byCount('e.employee_code'));
assert.match(wrongCount, /must count the consultants who have these amounts/);
assert.match(wrongCount, /\(e\.employee_code\)/);
const fixed = wrongCount.match(/CASE WHEN .*? END/)[0];
assert.equal(fixed, "CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END");
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, ${fixed} AS invoiced ${leftJoin}`), null);
assert.match(await unprinted(byCount('employee_code', 'total_amount')), /with i the alias of the table the amount comes from/);
// The note says how to sort, and for a figure over part of a group, how to write the table instead.
assert.match(note, /ORDER BY <its column name> \+ 0 DESC/);
const partNote = await unprinted(`SELECT e.cost_centre, ROUND(SUM(CASE WHEN MONTH(i.invoice_date) = 4 THEN i.total_amount END)) AS april ${join}`);
assert.match(partNote, /over part of each group/);
assert.match(partNote, /write the table long/);
// The join hint looks at the FROM part only, not at a comma in GROUP BY.
assert.doesNotMatch(await unprinted('SELECT period, status, SUM(amount_payable) FROM consultant_work_reports GROUP BY period, status'), /In a join/);
assert.match(await unprinted('SELECT e.cost_centre, SUM(total_amount) FROM consultant_invoices, consultant_engagements e WHERE e.id = engagement_id GROUP BY e.cost_centre'), /In a join/);
// Second re-check, 11 Dec 2026: the count must cover only rows that have the amount. SUM and AVG skip a NULL, the
// count does not: 65 of the 68 approved work reports of July 2026 had no amount_payable, so a guard that counted 67
// consultants printed the total of 3.
const july = "SELECT period, CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(amount_payable)) END AS payable FROM consultant_work_reports WHERE status = 'APPROVED' GROUP BY period";
assert.equal(smallGroupGuardMissing('consultant_mgmt', july)?.unfiltered, true);
const julyKept = july.replace("status = 'APPROVED'", "status = 'APPROVED' AND amount_payable IS NOT NULL");
assert.equal(smallGroupGuardMissing('consultant_mgmt', julyKept), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', july.replace("status = 'APPROVED'", "amount_payable IS NOT NULL AND status = 'APPROVED'")), null);
assert.doesNotThrow(() => enforceGroupedOnly(pay, julyKept)); // the pay lock lets the filter through
assert.doesNotThrow(() => enforceGroupedOnly(pay, 'SELECT period, COUNT(*) FROM consultant_work_reports WHERE amount_payable IS NULL GROUP BY period'));
assert.throws(() => enforceGroupedOnly(pay, julyKept.replace('amount_payable IS NOT NULL', 'amount_payable > 50000')), /only inside SUM/);
assert.throws(() => enforceGroupedOnly(pay, 'SELECT employee_code FROM consultant_work_reports WHERE amount_payable IS NOT NULL'), /cannot also use employee_code/);
// Not a filter for every row: inside an OR, after NOT, or for another table. Third re-check, 11 Dec 2026: nor the
// AND of a BETWEEN ("0 BETWEEN 1 AND amount_payable IS NOT NULL" is "(0 BETWEEN 1 AND amount_payable) IS NOT NULL",
// true on every row, and printed July's total of 3) or an AND inside a CASE.
for (const where of ["status = 'APPROVED' OR amount_payable IS NOT NULL", "status = 'APPROVED' AND NOT amount_payable IS NOT NULL", "status = 'APPROVED' || amount_payable IS NOT NULL",
  "status = 'APPROVED' XOR amount_payable IS NOT NULL", "status = 'APPROVED' AND 0 BETWEEN 1 AND amount_payable IS NOT NULL", "status = 'APPROVED' AND 1 NOT BETWEEN 2 AND amount_payable IS NOT NULL",
  "CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 AND amount_payable IS NOT NULL AND 1 END", "status = 'APPROVED' AND CASE WHEN 1 AND amount_payable IS NOT NULL AND 1 THEN 1 ELSE 1 END",
  "(status = 'APPROVED' AND amount_payable IS NOT NULL AND 1) IS NOT TRUE", "(status = 'APPROVED' OR 1 AND amount_payable IS NOT NULL)", "status = 'APPROVED' AND amount_payable IS NOT NULL IS TRUE",
  "status = 'APPROVED' AND (amount_payable) IS NOT NULL"]) {
  assert.equal(smallGroupGuardMissing('consultant_mgmt', july.replace("status = 'APPROVED'", where))?.unfiltered, true, where);
}
// Brackets round the whole WHERE, or round one of its conditions, change nothing; nor does a date range before the
// filter, or a CASE that is a condition of its own.
for (const where of ["(status = 'APPROVED' AND amount_payable IS NOT NULL)", "status = 'APPROVED' AND (amount_payable IS NOT NULL)", "((status = 'APPROVED') AND ((amount_payable IS NOT NULL)))",
  "submitted_at BETWEEN '2026-04-01' AND '2026-06-30' AND amount_payable IS NOT NULL", "CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END = 1 AND amount_payable IS NOT NULL",
  "status IN ('APPROVED', 'PAID') && `amount_payable` IS NOT NULL", "(status = 'APPROVED' OR status = 'PAID') AND amount_payable IS NOT NULL"]) {
  assert.equal(smallGroupGuardMissing('consultant_mgmt', july.replace("status = 'APPROVED'", where)), null, where);
}
assert.equal(smallGroupGuardMissing('consultant_mgmt', guarded.replace('i.total_amount IS NOT NULL', 'e.total_amount IS NOT NULL'))?.unfiltered, true);
assert.equal(smallGroupGuardMissing('consultant_mgmt', guarded.replace('i.total_amount IS NOT NULL', 'total_amount IS NOT NULL')), null); // bare: the amount's table
assert.equal(smallGroupGuardMissing('consultant_mgmt', guarded.replace(' AND i.total_amount IS NOT NULL', ''))?.unfiltered, true);
// Each branch of a UNION needs its own, and even then a UNION is held (below).
assert.equal(smallGroupGuardMissing('consultant_mgmt', `${july} UNION ALL ${julyKept}`)?.unfiltered, true);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `${julyKept} UNION ALL ${julyKept}`)?.totals, true);
// Fourth re-check, 14 Dec 2026: a figure across the groups beside them. With one group shown as 'fewer than 5', a
// total row (WITH ROLLUP, a UNION 'Total' branch), a running total or a share of the total (OVER) gives the hidden
// group's pay by subtraction. Such a query is held whether or not a group is hidden; the groups alone still print.
const julyTotalRow = julyKept.replace('SELECT period,', "SELECT 'Total',").replace(' GROUP BY period', '');
for (const sql of [`${julyKept} WITH ROLLUP`, `${julyKept} UNION ALL ${julyTotalRow}`, `(${julyKept}) UNION (${julyTotalRow})`,
  julyKept.replace(' AS payable', " AS payable, CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(100 * SUM(amount_payable) / SUM(SUM(amount_payable)) OVER ()) END AS share"),
  julyKept.replace('ELSE ROUND(SUM(amount_payable)) END', 'ELSE ROUND(SUM(SUM(amount_payable)) OVER (ORDER BY period)) END'),
  julyKept.replace(' GROUP BY period', ' GROUP BY period WINDOW w AS (ORDER BY period)').replace('ELSE ROUND(SUM(amount_payable)) END', 'ELSE ROUND(SUM(SUM(amount_payable)) OVER w) END')]) {
  assert.equal(smallGroupGuardMissing('consultant_mgmt', sql)?.totals, true, sql);
}
assert.equal(smallGroupGuardMissing('consultant_mgmt', `${julyKept} ORDER BY payable + 0 DESC`), null); // the groups alone
assert.equal(smallGroupGuardMissing('consultant_mgmt', julyTotalRow), null); // the total alone: one group of its own
assert.equal(smallGroupGuardMissing('consultant_mgmt', julyKept.replace("'APPROVED'", "'UNION'")), null); // the word in a string
assert.equal(smallGroupGuardMissing('consultant_mgmt', 'SELECT period, COUNT(DISTINCT employee_code) FROM consultant_work_reports GROUP BY period WITH ROLLUP'), null); // no amount
assert.match(await unprinted(`${julyKept} WITH ROLLUP`), /total or subtotal row \(WITH ROLLUP, a UNION branch\) or a window function \(OVER\)/);
// Fifth re-check, 14 Dec 2026: the same figure written another way, each reading the amounts at a second query level:
// a grand total from a joined derived table (CROSS JOIN or a comma) or a scalar subquery, WITH tables, a share of the
// total with its own guard in the subquery (as the subquery note used to suggest), a correlated running total. Once
// ROLLUP was held these printed beside a 'fewer than 5' month. Two breakdowns side by side are held too.
const G = (p = '') => `CASE WHEN COUNT(DISTINCT ${p}employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(${p}amount_payable)) END`;
const perMonth = `SELECT period, ${G()} AS payable FROM consultant_work_reports WHERE amount_payable IS NOT NULL GROUP BY period`;
const allMonths = `SELECT ${G()} AS total_payable FROM consultant_work_reports WHERE amount_payable IS NOT NULL`;
const levels = [
  `SELECT g.period, g.payable, t.total_payable FROM (${perMonth}) g CROSS JOIN (${allMonths}) t`,
  `SELECT g.period, g.payable, t.total_payable FROM (${perMonth}) g, (${allMonths}) t`,
  `SELECT w.period, ${G('w.')} AS payable, (SELECT ${G('x.')} FROM consultant_work_reports x WHERE x.amount_payable IS NOT NULL) AS total_payable FROM consultant_work_reports w WHERE w.amount_payable IS NOT NULL GROUP BY w.period`,
  `SELECT w.period, ${G('w.')} AS payable, (SELECT ${G('x.')} FROM consultant_work_reports x WHERE x.period <= w.period AND x.amount_payable IS NOT NULL) AS running_total FROM consultant_work_reports w WHERE w.amount_payable IS NOT NULL GROUP BY w.period`,
  `WITH m AS (${perMonth}), t AS (${allMonths}) SELECT m.period, m.payable, t.total_payable FROM m CROSS JOIN t`,
  `SELECT w.period, CASE WHEN COUNT(DISTINCT w.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(100 * SUM(w.amount_payable) / (SELECT ${G('x.')} FROM consultant_work_reports x WHERE x.amount_payable IS NOT NULL), 1) END AS share FROM consultant_work_reports w WHERE w.amount_payable IS NOT NULL GROUP BY w.period`,
  `SELECT a.period, a.payable, b.invoiced FROM (${perMonth}) a JOIN (SELECT period, CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(total_amount)) END AS invoiced FROM consultant_invoices WHERE total_amount IS NOT NULL GROUP BY period) b ON b.period = a.period`,
];
for (const sql of levels) {
  assert.doesNotThrow(() => enforceGroupedOnly(pay, sql), sql); // the pay lock lets all of them through
  const miss = smallGroupGuardMissing('consultant_mgmt', sql);
  assert.deepEqual([miss?.totals, miss?.why], [true, 'levels'], sql);
}
assert.match(await unprinted(levels[0]), /reads amount_payable at more than one level of the query/);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT * FROM (${perMonth}) g ORDER BY g.period`), null); // one level, from outside
assert.equal(smallGroupGuardMissing('consultant_mgmt', allMonths), null); // the total alone
// Words in backticked names are not keywords: an alias with "over" or "Union", a WITH table called rollup.
for (const alias of ['`Paid over the quarter`', '`Month-over-month`', '`Union`']) {
  const sql = perMonth.replace(' AS payable', ` AS ${alias}`);
  assert.doesNotThrow(() => enforceGroupedOnly(pay, sql), alias);
  assert.equal(smallGroupGuardMissing('consultant_mgmt', sql), null, alias);
}
assert.equal(smallGroupGuardMissing('consultant_mgmt', `WITH rollup AS (${perMonth}) SELECT * FROM rollup`), null);
// The trailing ';' is cut by a loop: /[\s;]+$/ retried from every space of a long run of spaces inside the query.
const spacesStart = Date.now();
assert.equal(smallGroupGuardMissing('consultant_mgmt', perMonth.replace(' WHERE', `${' '.repeat(100000)}WHERE`) + ';'), null);
assert.ok(Date.now() - spacesStart < 1000, `a run of spaces took ${Date.now() - spacesStart} ms`);
// A trailing ';' (MySQL runs the query without it): the filter as the WHERE's last condition still counts (third
// re-check's fix read "amount_payable IS NOT NULL;" as no filter, and the note asked for the filter it had).
const julyOnly = "SELECT CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(amount_payable)) END FROM consultant_work_reports WHERE period = '2026-07' AND amount_payable IS NOT NULL";
for (const end of [';', ' ;\n', ';;', '; \n ;']) {
  assert.equal(smallGroupGuardMissing('consultant_mgmt', julyOnly + end), null, JSON.stringify(end));
  assert.equal(smallGroupGuardMissing('consultant_mgmt', `${julyKept}${end}`), null, JSON.stringify(end));
  assert.equal(smallGroupGuardMissing('consultant_mgmt', `${julyOnly.replace(' AND amount_payable IS NOT NULL', '')}${end}`)?.unfiltered, true);
}
assert.equal(smallGroupGuardMissing('consultant_mgmt', `${julyOnly.replace('amount_payable IS NOT NULL', '(amount_payable IS NOT NULL)')};`), null);
// A column the schema declares NOT NULL needs none (rate_amount).
const rates = "SELECT r.rate_type_id, CASE WHEN COUNT(DISTINCT r.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(AVG(r.rate_amount)) END AS avg_rate FROM consultant_engagement_rates r WHERE r.is_active = 1 GROUP BY r.rate_type_id";
assert.equal(smallGroupGuardMissing('consultant_mgmt', rates)?.unfiltered, true);
assert.equal(smallGroupGuardMissing('consultant_mgmt', rates, { notNull: new Set(['rate_amount']) }), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', july, { notNull: new Set(['rate_amount']) })?.unfiltered, true);
// The note says so, and its fix prints; the first note for an unguarded table already asks for the filter.
const nullNote = await unprinted(july);
assert.match(nullNote, /Some rows have no amount_payable/);
assert.match(nullNote, /Add amount_payable IS NOT NULL to that query's WHERE/);
assert.match(await unprinted('SELECT period, SUM(amount_payable) FROM consultant_work_reports GROUP BY period'), /add amount_payable IS NOT NULL to that query's WHERE/);
assert.doesNotMatch(await unprinted(rates.replace(/CASE WHEN .*? END/, 'AVG(r.rate_amount)'), { columnInfo: async () => ({ notNull: new Set(['rate_amount']) }) }), /IS NOT NULL/);
// Which table an amount is read from (re-check, 11 Dec 2026). A table of an outer query: SUM(o.total_amount) in a
// subquery is summed over the outer query's group while the count covers the subquery's rows (7 of 13 such figures
// were for 1 to 4 people). With a bare name too, when the subquery's own table does not hold the column.
const outer = (amount, count = 'x.employee_code', table = 'consultant_invoices') => `SELECT o.period, o.status, (SELECT CASE WHEN COUNT(DISTINCT ${count}) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(${amount})) END FROM ${table} x WHERE x.period = o.period AND x.total_amount IS NOT NULL) AS v FROM consultant_invoices o GROUP BY o.period, o.status`;
assert.equal(smallGroupGuardMissing('consultant_mgmt', outer('o.total_amount'))?.why, 'unclear');
const SCHEMA = { consultant_work_reports: ['employee_code', 'amount_payable', 'status', 'period', 'submitted_at', 'engagement_id'], consultant_invoices: ['employee_code', 'total_amount', 'status', 'period', 'engagement_id'], consultant_engagements: ['id', 'employee_code', 'cost_centre', 'period'], consultant_engagement_rates: ['employee_code', 'rate_amount', 'rate_type_id'], consultant_rate_types: ['id', 'name'] };
const holds = (t, c) => SCHEMA[t]?.includes(c);
assert.equal(smallGroupGuardMissing('consultant_mgmt', outer('total_amount', 'employee_code', 'consultant_engagements'), { holds })?.why, 'unclear');
assert.equal(smallGroupGuardMissing('consultant_mgmt', outer('x.total_amount')), null); // the subquery's own table
// Third re-check: a bare amount and count at a level that reads DUAL, a subquery or a WITH table belong to the outer
// query, so they count and sum its whole group, while that level's WHERE tests one row of it. With the schema, a
// table it does not know holds nothing either. A WITH table that does its own guarded sum is fine.
const overDual = (from) => `SELECT (SELECT CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(amount_payable)) END FROM ${from} WHERE amount_payable IS NOT NULL) AS payable FROM consultant_work_reports o WHERE o.period = '2026-07'`;
for (const [from, prefix] of [['DUAL', ''], ['(SELECT 1 AS one) d', ''], ['w', 'WITH w AS (SELECT 1 AS one) '], ['`w`', 'WITH `w` (one) AS (SELECT 1) '], ['JSON_TABLE(\'[1]\', \'$[*]\' COLUMNS (one INT PATH \'$\')) j', '']]) {
  assert.equal(smallGroupGuardMissing('consultant_mgmt', prefix + overDual(from))?.why, 'unclear', from);
  assert.equal(smallGroupGuardMissing('consultant_mgmt', prefix + overDual(from), { holds })?.why, 'unclear', from);
}
assert.equal(smallGroupGuardMissing('consultant_mgmt', julyKept.replace('FROM consultant_work_reports', 'FROM no_such_table'), { holds })?.why, 'unclear');
assert.equal(smallGroupGuardMissing('consultant_mgmt', julyKept, { holds }), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', `WITH t AS (${julyKept}) SELECT * FROM t`, { holds }), null);
// A FROM in 1,600 brackets with 70 figures took 4 s: past 50 brackets the table counts as a subquery.
const deepStart = Date.now();
const deep = `SELECT period, CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5' ELSE ${Array(70).fill('ROUND(SUM(amount_payable))').join(' + ')} END FROM ${'('.repeat(1600)}consultant_work_reports${')'.repeat(1600)} WHERE amount_payable IS NOT NULL GROUP BY period`;
assert.equal(smallGroupGuardMissing('consultant_mgmt', deep)?.why, 'unclear');
assert.equal(smallGroupGuardMissing('consultant_mgmt', deep.replace(/\(+consultant_work_reports\)+/, '(((consultant_work_reports)))')), null);
assert.ok(Date.now() - deepStart < 1000, `deep brackets took ${Date.now() - deepStart} ms`);
// A bracketed join is a join (it read as one table).
const bracketed = (count) => `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT ${count}) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END AS v FROM (consultant_engagements e LEFT JOIN consultant_invoices i ON i.engagement_id = e.id) WHERE i.total_amount IS NOT NULL GROUP BY e.cost_centre`;
assert.equal(smallGroupGuardMissing('consultant_mgmt', bracketed('e.employee_code'))?.why, 'other');
assert.equal(smallGroupGuardMissing('consultant_mgmt', bracketed('employee_code'))?.why, 'other');
assert.equal(smallGroupGuardMissing('consultant_mgmt', bracketed('i.employee_code')), null);
// With the schema, a bare name in a join is read from the one table that has it (it used to be held back): a bare
// count and amount beside a lookup table with no employee_code, and a prefixed count beside a bare amount.
const lookup = "SELECT t.name, CASE WHEN COUNT(DISTINCT employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(AVG(rate_amount)) END AS avg_rate FROM consultant_engagement_rates r JOIN consultant_rate_types t ON t.id = r.rate_type_id GROUP BY t.name";
assert.equal(smallGroupGuardMissing('consultant_mgmt', lookup, { holds, notNull: new Set(['rate_amount']) }), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', lookup, { notNull: new Set(['rate_amount']) })?.why, 'unclear'); // no schema: cannot tell
assert.equal(smallGroupGuardMissing('consultant_mgmt', guarded.replace('SUM(i.total_amount)', 'SUM(total_amount)'), { holds }), null);
assert.equal(smallGroupGuardMissing('consultant_mgmt', byCount('employee_code', 'total_amount'), { holds })?.why, 'other'); // both tables have employee_code
// The notes for these say what is wrong, use the figure's own aggregate, and their examples print.
const outerNote = await unprinted(outer('o.total_amount'));
assert.match(outerNote, /o is not one of the tables this query's FROM reads/);
assert.match(await unprinted(byCount('employee_code', 'AVG(total_amount)').replace('SUM(AVG(total_amount))', 'AVG(total_amount)')), /ROUND\(AVG\(i\.total_amount\)\)/);
const subNote = await unprinted(`SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(100 * SUM(i.total_amount) / (SELECT SUM(x.total_amount) FROM consultant_invoices x), 1) END AS share ${join}`);
assert.match(subNote, /sits in a subquery inside the 'fewer than 5' test/);
assert.match(subNote, /A total, running total or share of the total is not printed beside the groups/);
assert.doesNotMatch(subNote, /its own such CASE/); // it used to lead the model to a printed share of the total
assert.doesNotMatch(subNote, /x\.employee_code/); // the subquery's alias means nothing outside it
// Not a figure of the whole group: another column beside the amount, even with no comparison sign.
for (const part of ['SUM(i.total_amount * POW(0, ABS(MONTH(i.invoice_date) - 4)))', 'SUM(i.total_amount * (i.approved_rejected_at IS NOT NULL))', 'SUM(i.total_amount * (MONTH(i.invoice_date) DIV 4))']) {
  assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(${part}) END AS v ${join}`)?.conditional, true, part);
}
for (const whole of ['SUM(CAST(i.total_amount AS DECIMAL(14, 2)))', 'SUM(i.total_amount / 1e5)', 'SUM(DISTINCT i.total_amount)']) {
  assert.equal(smallGroupGuardMissing('consultant_mgmt', `SELECT e.cost_centre, CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(${whole}) END AS v ${join}`), null, whole);
}
// The literal is the whole branch: 'fewer than 5' + SUM(...) is the sum in MySQL.
assert.ok(smallGroupGuardMissing('consultant_mgmt', guarded.replace("'fewer than 5' ELSE", "'fewer than 5' + ROUND(SUM(i.total_amount)) ELSE")));
console.log('privacy: all checks passed');
// Importing the sql module starts a read of the approved rules (rules.js); with a database reachable its open
// connection would keep this process alive (it hung CI until the step's env left AI_DB_NAME empty).
process.exit(0);
