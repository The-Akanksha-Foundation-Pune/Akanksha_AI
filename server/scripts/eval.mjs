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
// the run prints its cost. Results go to eval_runs / eval_results (migration 015) when those tables exist,
// and always to eval/reports/<time>.json. The run's queries and model calls are not written to sql_runs
// or api_requests, so they do not show up as people's usage on the Admin page.
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env'), override: true });

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
const only = opt('case') ? new Set(opt('case').split(',').map((s) => s.trim())) : null;
const tag = opt('tag');
const fixedModel = opt('model');
const fixedEffort = opt('effort');
const label = opt('label');
const referenceOnly = flag('reference-only');
const save = !flag('no-save') && !referenceOnly;
const concurrency = Math.max(1, Number(opt('concurrency') || 2));
const repeat = Math.max(1, Number(opt('repeat') || 1)); // ask each case N times to see how steady its answers are

const [{ default: express }, registry, { runReadOnlySql }, { appPool, appWrite }, { score }] = await Promise.all([
  import('express'), import('../src/registry.js'), import('../src/schema.js'), import('../src/appDb.js'), import('../eval/score.js'),
]);
await registry.loadModules();
const { default: chatRouter } = await import('../src/routes/chat.js');
const { pickDatabase } = await import('../src/modules/autodb/index.js');

const fileCases = JSON.parse(fs.readFileSync(path.resolve(here, '../eval/cases.json'), 'utf8')).cases;
const saved = flag('no-saved') ? [] : await (await import('../src/modules/reports/index.js')).savedEvalCases();
const all = [...fileCases, ...saved];
const cases = all.filter((c) => c.active !== false && (!only || only.has(c.id)) && (!tag || (c.tags || []).includes(tag)));
if (!cases.length) { console.error('No cases match.'); process.exit(1); }

// The pipeline runs in-process, signed in as nobody (null user = full access, like an admin, no quota,
// credits or personal preferences). `req.evalRun` is the only way ctx.eval gets set.
const app = express();
app.use(express.json({ limit: '2mb' }));
let runId = null;
app.use((req, res, next) => { req.user = null; req.evalRun = { runId, model: fixedModel, effort: fixedEffort }; next(); });
app.use('/api/chat', chatRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

// One question (plus history) through POST /api/chat; reads the whole SSE stream.
async function ask(database, messages) {
  const r = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ database, messages }) });
  if (!r.ok) throw new Error(`chat ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const out = { text: '', queries: [], clarify: null, done: null, error: null };
  const byId = new Map();
  for (const block of (await r.text()).split('\n\n')) {
    const ev = /^event: (.+)$/m.exec(block)?.[1];
    const raw = /^data: (.*)$/m.exec(block)?.[1];
    if (!ev || raw == null) continue;
    const data = JSON.parse(raw);
    if (ev === 'text') out.text += data.text;
    else if (ev === 'tool' && data.tool === 'run_sql') { const q = { sql: data.ui?.sql || null, error: null }; byId.set(data.id, q); out.queries.push(q); }
    else if (ev === 'tool_result' && byId.has(data.id)) byId.get(data.id).error = data.error || null;
    else if (ev === 'clarify') out.clarify = data.questions;
    else if (ev === 'done') out.done = data;
    else if (ev === 'error') out.error = data.message;
  }
  return out;
}

async function runCase(kase) {
  const t0 = Date.now();
  const result = { id: kase.id, question: kase.question, database: null, status: 'error', score: null, checks: [], expected: null, answer: '', queries: [], model: null, route: null, cost: 0, ms: 0, error: null };
  try {
    const auto = kase.database === 'auto';
    // The Auto picker as the app calls it for an admin (it needs a role for its per-role catalog cache).
    // record: false keeps its model call off api_requests, like the rest of the run.
    result.database = auto && !referenceOnly ? (await pickDatabase({ id: null, role: 'admin' }, kase.question, { record: false })).database : auto ? kase.database_expected : kase.database;
    let reference = null;
    if (kase.reference_sql) {
      const refDb = kase.reference_database || (kase.database === 'auto' ? kase.database_expected : kase.database);
      reference = (await runReadOnlySql(refDb, kase.reference_sql, { maxRows: 500, timeoutMs: 120000 })).rows;
      result.expected = reference;
    }
    if (referenceOnly) {
      const ok = !kase.reference_sql || (reference && reference.length > 0);
      result.status = ok ? 'pass' : 'fail';
      result.checks = [{ name: 'reference query', ok, detail: kase.reference_sql ? `${reference?.length ?? 0} rows` : 'none (checks only)' }];
      return result;
    }
    const messages = [{ role: 'user', content: kase.question }];
    let turn = await ask(result.database, messages);
    const turns = [turn];
    const clarified = !!turn.clarify;
    // Answer a clarifying question the way the case says (or ask Prism to choose), then score the final answer.
    if (turn.clarify) {
      messages.push({ role: 'assistant', content: turn.text }, { role: 'user', content: kase.clarify_reply || 'Choose the most common reading of the question, say which you chose, and answer.' });
      turn = await ask(result.database, messages);
      turns.push(turn);
    }
    result.answer = turn.text;
    result.queries = turns.flatMap((t) => t.queries);
    result.model = turn.done?.model || null;
    result.route = turn.done?.route || null;
    result.rounds = turns.reduce((n, t) => n + (t.done?.rounds || 0), 0);
    result.stop = turn.done?.stop_reason || null;
    result.emptyRetry = turns.map((t) => t.done?.emptyRetry).find(Boolean) || null;
    result.numbers = turns.at(-1)?.done?.numbers || null; // grounding check on the final answer
    result.cost = turns.reduce((s, t) => s + (t.done?.costUsd || 0), 0);
    if (turn.error) throw new Error(turn.error);
    Object.assign(result, score(kase, { answer: result.answer, queries: result.queries, clarified, database: result.database }, reference));
  } catch (err) {
    result.status = 'error';
    result.error = err.message;
  } finally {
    result.ms = Date.now() - t0;
  }
  return result;
}

// eval_runs / eval_results exist only after migration 015; without them the run is kept in the JSON report.
let tables = false;
if (save) {
  try { await appPool().query('SELECT 1 FROM eval_runs LIMIT 0'); tables = true; } catch { console.log('eval tables not found (migration 015): results go to the JSON report only'); }
}
let commit = null;
try { commit = execSync('git rev-parse --short HEAD', { cwd: here, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a checkout */ }
if (tables) {
  const r = await appWrite('INSERT INTO eval_runs (label, git_commit, model, effort, cases_total) VALUES (?, ?, ?, ?, ?)', [label, commit, fixedModel, fixedEffort, cases.length * (referenceOnly ? 1 : repeat)]);
  runId = r?.insertId || null;
}

console.log(`${referenceOnly ? 'Reference queries' : 'Eval'}: ${cases.length} case(s)${repeat > 1 && !referenceOnly ? ` × ${repeat}` : ''}${fixedModel ? `, model ${fixedModel}` : ', router chooses the model'}${fixedEffort ? `, effort ${fixedEffort}` : ''}\n`);
const results = [];
const queue = referenceOnly ? [...cases] : cases.flatMap((c) => Array.from({ length: repeat }, () => c));
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (queue.length) {
    const kase = queue.shift();
    const r = await runCase(kase);
    results.push(r);
    const mark = r.status === 'pass' ? 'PASS' : r.status === 'fail' ? 'FAIL' : 'ERR ';
    const why = (r.emptyRetry ? `  [${r.emptyRetry}-answer retry]` : '') + (r.numbers?.unmatched?.length ? `  [untraced: ${r.numbers.unmatched.map((u) => u.text).join(', ')}]` : '') + (r.status === 'pass' ? '' : `  ${r.error || r.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join(' | ')}`);
    console.log(`${mark}  ${r.id.padEnd(28)} ${(r.model || '').replace('claude-', '').padEnd(12)} $${r.cost.toFixed(3)}  ${(r.ms / 1000).toFixed(0)}s${why}`);
    if (runId) {
      await appWrite(
        `INSERT INTO eval_results (run_id, case_id, database_name, question, status, score, checks, expected, answer, queries, model, route, cost_usd, latency_ms, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [runId, r.id, r.database, r.question, r.status, r.score, JSON.stringify(r.checks), JSON.stringify((r.expected || []).slice(0, 100)), r.answer, JSON.stringify(r.queries), r.model, r.route, r.cost.toFixed(6), r.ms, r.error],
      );
    }
  }
}));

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
if (runId) {
  await appWrite('UPDATE eval_runs SET finished_at = NOW(), passed = ?, failed = ?, errored = ?, cost_usd = ? WHERE id = ?', [count('pass'), count('fail'), count('error'), cost.toFixed(4), runId]);
  console.log(`Saved as eval run #${runId} (Admin > Accuracy).`);
}
if (!referenceOnly) {
  const dir = path.resolve(here, '../eval/reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  fs.writeFileSync(file, JSON.stringify({ label, commit, model: fixedModel, effort: fixedEffort, runId, results }, null, 2));
  console.log(`Report: ${path.relative(process.cwd(), file)}`);
}
server.close();
process.exit(0);
