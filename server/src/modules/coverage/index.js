// Coverage module: the strip under an answer that shows how much of what was asked the figures cover
// (user request, 29 Nov 2026). The rules file already tells Prism to check coverage and say it in words; this
// gives the same check a shape the app can draw, so a gap shows without reading the caveats.
//
// The numbers come from the database, not from the model: note_coverage takes one SELECT, the server runs it
// under the same rules as run_sql and reads `covered`, `total` and `years` from its single row. Nothing here
// stops the turn. The client hides the tool call from the steps list and draws the strip from its result
// (client/src/modules/coverage.jsx); chat.js stores it with the answer (message_extras, migration 011).
// Switch off with module.coverage.enabled = 0.
import { guardedQuery } from '../sql/index.js';

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const pick = (row, names) => { for (const k of Object.keys(row)) if (names.includes(k.toLowerCase())) return row[k]; return undefined; };

export default {
  name: 'coverage',
  order: 13, // static text, in front of the glossary's cache breakpoint

  prompt: () => [{
    text:
      'Coverage strip. When your answer gives figures across several schools, years, grades or assessment rounds (a total, an average, a ranking, a comparison), ' +
      'call note_coverage once, in the same round as the query that answers the question when you can. Its sql is one SELECT returning one row: ' +
      '`covered` = how many of the things asked about have records for what was asked, `total` = how many of them there are (every school on record, or the ones the person named), ' +
      'and, where it applies, `years` = the academic years or the period the figures cover, as text. ' +
      'The app draws this as a small bar under your answer. Do not call it for a question about one student, one school or one record, for a question you decline, or before asking the person to clarify. ' +
      'It does not replace words: still say in the answer what is not recorded, as the rules require.',
  }],

  tools: [{
    definition: {
      name: 'note_coverage',
      description: 'Record how much of what was asked the answer\'s figures cover, read from the data. Shown to the person as a small bar under the answer.',
      input_schema: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: 'One SELECT returning exactly one row with the columns covered (number), total (number) and optionally years (text).' },
          unit: { type: 'string', description: 'What is being counted, plural and lower case: "schools", "grades", "assessment rounds".' },
          note: { type: 'string', description: 'One plain sentence on what is missing, or empty when nothing is. No table or column names.' },
        },
        required: ['sql', 'unit'],
        additionalProperties: false,
      },
      strict: true,
    },
    describe: () => ({}),
    async execute(input, ctx) {
      const sql = typeof input?.sql === 'string' ? input.sql.trim() : '';
      if (!sql) throw new Error('sql is required');
      // not linked to the message: it is a check on the answer, not one of the queries that produced it
      const result = await guardedQuery(ctx, sql, { maxRows: 2, linkToMessage: false });
      const row = result.rows[0];
      if (!row) throw new Error('The coverage query returned no row; it must return exactly one');
      const covered = Number(pick(row, ['covered']));
      const total = Number(pick(row, ['total']));
      if (!Number.isFinite(covered) || !Number.isFinite(total) || total <= 0 || covered < 0) throw new Error('The row must have numeric columns named covered and total, with total above 0');
      const years = pick(row, ['years', 'period']);
      const coverage = {
        covered: Math.min(covered, total), total,
        unit: clean(input.unit, 40) || 'schools',
        years: years == null ? '' : clean(years, 120),
        note: clean(input.note, 240),
      };
      (ctx.extras ||= {}).coverage = coverage;
      return {
        content: `Recorded: ${coverage.covered} of ${coverage.total} ${coverage.unit}${coverage.years ? `, ${coverage.years}` : ''}. The person sees this as a bar under your answer.`,
        ui: { coverage },
      };
    },
  }],
};
