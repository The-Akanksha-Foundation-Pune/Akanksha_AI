// The accuracy test (eval set) itself, shared by `npm run eval` (scripts/eval.mjs) and the "Run accuracy test"
// control in Admin > Accuracy (modules/evalrun). Each case is asked through the real chat pipeline (same prompt,
// rules file, modules, router and SQL guard as a person gets) and its answer is scored by eval/score.js.
//
// The pipeline runs in an in-process Express app of its own, signed in as nobody (req.user = null: full access,
// no quota, credits or personal preferences) with req.evalRun set, which is the only way ctx.eval gets set. So
// the run's model calls stay out of api_requests, its queries out of sql_runs, and nobody's usage, prompt
// count or credit moves.
//
// One run at a time across the laptop and the server (they share the AI database): a run holds the MySQL named
// lock LOCK on its own connection until it ends; the lock goes with the connection if the process dies.
// At most 2 questions are asked at once: AFDW.full_assessment_data times out under more load.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appPool } from '../src/appDb.js';
import { runReadOnlySql } from '../src/schema.js';
import { score } from './score.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const LOCK = 'prism_eval_run';
export const MAX_CONCURRENCY = 2;
export const DEFAULT_CASE_USD = 0.05; // used for a case no earlier run has priced

// ---------------------------------------------------------------------------------------------------------
// Cases

export function fileCases() {
  return JSON.parse(fs.readFileSync(path.resolve(here, 'cases.json'), 'utf8')).cases;
}

// eval/cases.json plus the reported wrong answers a super admin added to the eval set (ids "report-<n>").
export async function loadCases({ saved = true } = {}) {
  const extra = saved ? await (await import('../src/modules/reports/index.js')).savedEvalCases() : [];
  return [...fileCases(), ...extra].filter((c) => c.active !== false);
}

export const selectCases = (all, { ids = null, tag = null } = {}) => {
  const only = ids?.length ? new Set(ids) : null;
  return all.filter((c) => (!only || only.has(c.id)) && (!tag || (c.tags || []).includes(tag)));
};

// What each case cost in earlier runs, as a price list: { [caseId]: { [model or 'router']: usd } }, plus the
// average per model over all cases. Errors (cost 0, or a partial cost) are left out.
export async function pastCosts() {
  try {
    const [rows] = await appPool().query(
      `SELECT r.case_id, COALESCE(er.model, 'router') AS model, AVG(r.cost_usd) AS usd
         FROM eval_results r JOIN eval_runs er ON er.id = r.run_id
        WHERE r.status <> 'error' AND r.cost_usd > 0
        GROUP BY r.case_id, COALESCE(er.model, 'router')`);
    const byCase = {};
    const sums = {};
    for (const r of rows) {
      (byCase[r.case_id] ||= {})[r.model] = Number(r.usd);
      const s = (sums[r.model] ||= { usd: 0, n: 0 });
      s.usd += Number(r.usd); s.n++;
    }
    const average = Object.fromEntries(Object.entries(sums).map(([m, s]) => [m, s.usd / s.n]));
    return { byCase, average };
  } catch {
    return { byCase: {}, average: {} };
  }
}

// Expected cost of one ask of a case: its own past cost with this model (or the router), else with any model,
// else the average for the model, else DEFAULT_CASE_USD.
export function caseEstimate(prices, caseId, model) {
  const key = model || 'router';
  const mine = prices.byCase[caseId] || {};
  if (mine[key] != null) return mine[key];
  const any = Object.values(mine);
  if (any.length) return any.reduce((a, b) => a + b, 0) / any.length;
  return prices.average[key] ?? DEFAULT_CASE_USD;
}

export const estimate = (prices, cases, { model = null, repeat = 1 } = {}) =>
  cases.reduce((s, c) => s + caseEstimate(prices, c.id, model), 0) * repeat;

// ---------------------------------------------------------------------------------------------------------
// One run

const gitCommit = () => {
  try { return execSync('git rev-parse --short HEAD', { cwd: here, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; }
};

const busy = (msg) => Object.assign(new Error(msg), { status: 409 });

/**
 * Run cases through Prism and score them.
 *   cases          the cases to ask (see loadCases / selectCases)
 *   model, effort  fixed model / effort (the router is skipped), or null for what a person would get
 *   repeat         ask each case this many times (are the answers steady?)
 *   concurrency    questions at once, at most MAX_CONCURRENCY
 *   maxUsd         stop starting new questions once the run has spent this much (null = no cap)
 *   referenceOnly  run only the reference queries: free, nothing saved
 *   save           write eval_runs / eval_results (when migration 015 is applied)
 *   onStart({runId, total}), onAsk(caseId, totals), onResult(result, totals)   progress callbacks
 *   shouldStop()   checked before each question; true stops the run
 * Returns { runId, results, totals, stopped } where stopped is null, 'cap' or 'asked'.
 */
export async function runEval({
  cases, model = null, effort = null, repeat = 1, concurrency = MAX_CONCURRENCY, label = null, maxUsd = null,
  referenceOnly = false, save = true, onStart = () => {}, onAsk = () => {}, onResult = () => {}, shouldStop = () => false,
}) {
  if (!cases?.length) throw Object.assign(new Error('No test questions chosen'), { status: 400 });
  repeat = referenceOnly ? 1 : Math.max(1, Math.floor(Number(repeat) || 1));
  concurrency = Math.min(MAX_CONCURRENCY, Math.max(1, Math.floor(Number(concurrency) || 1)));

  const conn = await appPool().getConnection();
  let server = null;
  let runId = null;
  try {
    const [[lock]] = await conn.query('SELECT GET_LOCK(?, 0) AS got', [LOCK]);
    if (!Number(lock.got)) throw busy('An accuracy test is already running (here or on the other Prism server). Wait for it to finish.');

    const [{ default: express }, { default: chatRouter }, { pickDatabase }] = await Promise.all([
      import('express'), import('../src/routes/chat.js'), import('../src/modules/autodb/index.js'),
    ]);
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use((req, _res, next) => { req.user = null; req.evalRun = { runId, model, effort }; next(); });
    app.use('/api/chat', chatRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r, j) => { server.once('listening', r); server.once('error', j); });
    const base = `http://127.0.0.1:${server.address().port}`;

    // One question (plus history) through POST /api/chat; reads the whole SSE stream.
    const ask = async (database, messages) => {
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
    };

    const runCase = async (kase) => {
      const t0 = Date.now();
      const result = { id: kase.id, question: kase.question, database: null, status: 'error', score: null, checks: [], expected: null, answer: '', queries: [], model: null, route: null, cost: 0, ms: 0, error: null };
      try {
        const auto = kase.database === 'auto';
        // The Auto picker as the app calls it for an admin (it needs a role for its per-role catalog cache).
        // record: false keeps its model call off api_requests, like the rest of the run.
        result.database = auto && !referenceOnly ? (await pickDatabase({ id: null, role: 'admin' }, kase.question, { record: false })).database : auto ? kase.database_expected : kase.database;
        let reference = null;
        if (kase.reference_sql) {
          const refDb = kase.reference_database || (auto ? kase.database_expected : kase.database);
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
    };

    // eval_runs / eval_results exist only after migration 015.
    let tables = false;
    if (save && !referenceOnly) {
      try { await conn.query('SELECT 1 FROM eval_runs LIMIT 0'); tables = true; } catch { /* results stay in memory / the CLI's JSON report */ }
    }
    const total = cases.length * repeat;
    if (tables) {
      const [r] = await conn.query('INSERT INTO eval_runs (label, git_commit, model, effort, cases_total) VALUES (?, ?, ?, ?, ?)', [label ? String(label).slice(0, 120) : null, gitCommit(), model, effort, total]);
      runId = r.insertId;
    }
    onStart({ runId, total, saved: tables });

    const results = [];
    const totals = { total, done: 0, pass: 0, fail: 0, error: 0, cost: 0, inFlight: [] };
    let stopped = null;
    const queue = cases.flatMap((c) => Array.from({ length: repeat }, () => c));
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (queue.length && !stopped) {
        if (shouldStop()) { stopped = 'asked'; break; }
        if (maxUsd != null && totals.cost >= maxUsd) { stopped = 'cap'; break; }
        const kase = queue.shift();
        totals.inFlight.push(kase.id);
        onAsk(kase.id, totals);
        const r = await runCase(kase);
        totals.inFlight.splice(totals.inFlight.indexOf(kase.id), 1);
        results.push(r);
        totals.done++; totals[r.status]++; totals.cost += r.cost;
        if (tables) {
          await conn.query(
            `INSERT INTO eval_results (run_id, case_id, database_name, question, status, score, checks, expected, answer, queries, model, route, cost_usd, latency_ms, error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [runId, r.id, r.database, r.question, r.status, r.score, JSON.stringify(r.checks), JSON.stringify((r.expected || []).slice(0, 100)), r.answer, JSON.stringify(r.queries), r.model, r.route, r.cost.toFixed(6), r.ms, r.error],
          );
        }
        onResult(r, totals);
      }
    }));

    if (tables) {
      // A run that stopped early says so in its label, since eval_runs has no note column.
      const why = stopped === 'cap' ? `stopped at the $${maxUsd} cap` : stopped === 'asked' ? 'stopped by hand' : null;
      const newLabel = why ? `${label ? `${label} · ` : ''}${why}`.slice(0, 120) : label;
      await conn.query('UPDATE eval_runs SET finished_at = NOW(), passed = ?, failed = ?, errored = ?, cost_usd = ?, label = ? WHERE id = ?',
        [totals.pass, totals.fail, totals.error, totals.cost.toFixed(4), newLabel ? String(newLabel).slice(0, 120) : null, runId]);
    }
    return { runId, results, totals, stopped };
  } finally {
    if (server) server.close();
    await conn.query('SELECT RELEASE_LOCK(?)', [LOCK]).catch(() => {});
    conn.release();
  }
}

// Whether a run holds the lock anywhere (this process or another one on the same AI database).
export async function lockHeld() {
  const [[r]] = await appPool().query('SELECT IS_USED_LOCK(?) AS who', [LOCK]);
  return r.who != null;
}
