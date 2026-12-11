import assert from 'node:assert/strict'
import { colLetter, layoutSheet } from './sheetGrid.js'

assert.equal(colLetter(0), 'A')
assert.equal(colLetter(25), 'Z')
assert.equal(colLetter(26), 'AA')

const rows = [
  ['School', 'Alumni'],
  ['ABMPS', '12'],
  ['A long school name that should widen this column', '4'],
]
const tight = layoutSheet({ rows }, {}, { header: true })
assert.equal(tight.widths.length, 2)
assert.ok(tight.widths[0] > tight.widths[1])
assert.equal(tight.rows.length, 3)
assert.equal(tight.numeric[1], true)
assert.equal(tight.numeric[0], false)

const filled = layoutSheet({ rows }, { w: 900, h: 420 }, { header: true })
assert.ok(filled.widths.length > 2)
assert.equal(filled.widths.reduce((n, w) => n + w, 0), 900 - 46 - 1)
assert.equal(filled.rows.length, rows.length)

const wide = layoutSheet({
  rows: [[
    'School name', 'A very long column heading that must stay readable', 'N', 'Short',
    'Another long heading for enrolment this year', 'City', 'Grade band', 'Notes',
  ], ['ABMPS', 'x', '12', 'Y', '1200', 'Pune', 'Primary', 'A longer note that should widen the column but not without limit']],
}, { w: 640 }, { header: true })
assert.equal(wide.widths.length >= 8, true)
assert.ok(wide.widths.every((w) => w >= 72 && w <= 280))
assert.ok(wide.widths[1] > wide.widths[2])
assert.equal(wide.rows.length, 2)

const longSheet = layoutSheet({ rows: Array.from({ length: 2000 }, (_, i) => [`School ${i}`, String(i)]) }, { w: 800 })
assert.equal(longSheet.rows.length, 2000)

const many = Array.from({ length: 400 }, (_, i) => [`Row ${i}`, String(i)])
const scrolled = layoutSheet({ rows: many }, { w: 600, h: 300 }, { header: true })
assert.equal(scrolled.rows.length, 400)

console.log('sheetGrid: all checks passed')
