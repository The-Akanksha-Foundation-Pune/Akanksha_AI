// Evaluation run: asks every test question in eval/cases.json through the real chat pipeline (same prompt,
// rules file, modules, router and SQL guard as a person gets) and checks each answer.
//
//   npm run eval --prefix server                       all active cases, models chosen by the router
//   npm run eval --prefix server -- --case raz-comp-division,headcount-now
//   npm run eval --prefix server -- --tag staff --model claude-sonnet-5-5 --effort low
//   npm run eval --prefix server -- --reference-only    runs only the reference queries: free, no model calls
//   npm run eval --prefix server -- --label "after RAZ rule" --no-save
//   npm run eval --prefix server -- --tag raz --repeat 3     asks each case 3 times: same question, same answer?
//   npm run eval --prefix server -- --tag reported           only the wrong answers added from Admin > Accuracy
//   npm run eval --prefix server -- --no-saved               only eval/cases.json
//
// Besides eval/cases.json, the run asks the reported wrong answers a super admin added to the eval set
// (answer_reports, migration 018; ids "report-<n>", tag "reported"), so a fixed mistake stays fixed.
//
// A case's reference query is run at eval time, so expected figures follow the live data. Reference
// queries and the answers' own queries are read-only (the same runReadOnlySql guard). Model calls are paid:
// the run prints its cost. The run itself is eval/runner.js, shared with Admin > Accuracy > Run accuracy test;
// only one run at a time can go, here or on the server (a MySQL named lock), at most 2 questions at once. Results go to eval_runs / eval_results (migration 015) when those tables exist,
// and always to eval/reports/<time>.json. The run's queries and model calls are not written to sql_runs
// or api_requests, so they do not show up as people's usage on the Admin page.
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env'), override: true });

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
const ids = opt('case') ? opt('case').split(',').map((s) => s.trim()) : null;
const tag = opt('tag');
const fixedModel = opt('model');
const fixedEffort = opt('effort');
const label = opt('label');
const referenceOnly = flag('reference-only');
const save = !flag('no-save') && !referenceOnly;
const repeat = Math.max(1, Number(opt('repeat') || 1)); // ask each case N times to see how steady its answers are

const registry = await import('../src/registry.js');
await registry.loadModules();
const runner = await import('../eval/runner.js');

const cases = runner.selectCases(await runner.loadCases({ saved: !flag('no-saved') }), { ids, tag });
if (!cases.length) { console.error('No cases match.'); process.exit(1); }
const concurrency = Math.min(runner.MAX_CONCURRENCY, Math.max(1, Number(opt('concurrency') || runner.MAX_CONCURRENCY)));
if (Number(opt('concurrency')) > runner.MAX_CONCURRENCY) console.log(`Concurrency capped at ${runner.MAX_CONCURRENCY} (full_assessment_data times out under more load).`);

console.log(`${referenceOnly ? 'Reference queries' : 'Eval'}: ${cases.length} case(s)${repeat > 1 && !referenceOnly ? ` × ${repeat}` : ''}${fixedModel ? `, model ${fixedModel}` : ', router chooses the model'}${fixedEffort ? `, effort ${fixedEffort}` : ''}`);
if (!referenceOnly) console.log(`Estimated cost from earlier runs: $${runner.estimate(await runner.pastCosts(), cases, { model: fixedModel, repeat }).toFixed(2)}`);
console.log('');

let out;
try {
  out = await runner.runEval({
    cases, model: fixedModel, effort: fixedEffort, repeat, concurrency, label, referenceOnly, save,
    onStart: ({ saved }) => { if (save && !saved) console.log('eval tables not found (migration 015): results go to the JSON report only'); },
    onResult: (r) => {
      const mark = r.status === 'pass' ? 'PASS' : r.status === 'fail' ? 'FAIL' : 'ERR ';
      const why = (r.emptyRetry ? `  [${r.emptyRetry}-answer retry]` : '') + (r.numbers?.unmatched?.length ? `  [untraced: ${r.numbers.unmatched.map((u) => u.text).join(', ')}]` : '') + (r.status === 'pass' ? '' : `  ${r.error || r.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join(' | ')}`);
      console.log(`${mark}  ${r.id.padEnd(28)} ${(r.model || '').replace('claude-', '').padEnd(12)} $${r.cost.toFixed(3)}  ${(r.ms / 1000).toFixed(0)}s${why}`);
    },
  });
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const { runId, results } = out;

const count = (s) => results.filter((r) => r.status === s).length;
const cost = results.reduce((s, r) => s + r.cost, 0);
if (repeat > 1 && !referenceOnly) {
  console.log('\nSteadiness (passes per case):');
  for (const c of cases) {
    const mine = results.filter((r) => r.id === c.id);
    const p = mine.filter((r) => r.status === 'pass').length;
    if (p !== mine.length) console.log(`  ${c.id.padEnd(28)} ${p}/${mine.length}`);
  }
}
console.log(`\n${count('pass')} passed, ${count('fail')} failed, ${count('error')} errors of ${results.length}.  Cost $${cost.toFixed(3)}.`);
if (runId) console.log(`Saved as eval run #${runId} (Admin > Accuracy).`);
if (!referenceOnly) {
  const dir = path.resolve(here, '../eval/reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  fs.writeFileSync(file, JSON.stringify({ label, model: fixedModel, effort: fixedEffort, runId, results }, null, 2));
  console.log(`Report: ${path.relative(process.cwd(), file)}`);
}
process.exit(0);
