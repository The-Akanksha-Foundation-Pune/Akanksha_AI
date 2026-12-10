// npm run review -- [--date YYYY-MM-DD] [--limit n] [--dry]
// Runs the nightly answer review (src/modules/review) for one Indian date, by hand. Default: yesterday.
//   --dry     write nothing (no review run, no reviews, no reports, no suggestions); print what it found instead.
//             The model calls still cost money and are written to api_requests, with no user.
//   --limit n review only the first n answers of the day.
//   --email   send the summary email, as the nightly run does (a run by hand sends none otherwise; not with --dry).
//   --show-email  print the summary email instead of sending it (works with --dry).
// Without --dry it needs migration 019, and does what the nightly job does.
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env'), override: true, quiet: true });
process.env.PRISM_NO_SCHEDULE = '1'; // this process must not start the nightly timer

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : undefined; };
const dryRun = process.argv.includes('--dry');
const { runReview, summaryEmail } = await import('../src/modules/review/index.js');

const r = await runReview({ date: arg('date'), limit: arg('limit') ? Number(arg('limit')) : null, dryRun, email: process.argv.includes('--email') && !dryRun });
console.log(`\n${r.date}: ${r.checked} of ${r.total} answers reviewed, ${r.flagged} flagged, ${r.suggestions} suggestions, $${r.cost.toFixed(3)}${r.note ? `\n${r.note}` : ''}`);
for (const x of r.results || []) {
  const free = x.checks.issues.map((c) => c.kind).join(', ');
  console.log(`\n${x.verdict.toUpperCase().padEnd(8)} ${x.confidence || '-'}  ${x.database_name}  $${x.cost.toFixed(4)}  ${String(x.question || '').replace(/\s+/g, ' ').slice(0, 110)}`);
  if (x.verdict !== 'ok' || free) {
    console.log(`         ${String(x.summary || '').replace(/\s+/g, ' ').slice(0, 400)}`);
    if (free) console.log(`         free checks: ${free}`);
    if (x.ruleGap) console.log(`         rule gap: ${x.ruleGap.slice(0, 300)}`);
  }
}
if (process.argv.includes('--show-email') && r.results) {
  const mail = summaryEmail(r, r.results, []);
  console.log(`\n----- email (not sent) -----\nSubject: ${mail.subject}\n\n${mail.text}\n----------------------------`);
}
if (!dryRun && r.runId) console.log(`\nSaved as review run #${r.runId} (Admin > Accuracy > Nightly review).`);
process.exit(0);
