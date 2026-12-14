// Run the accuracy test (eval set) from Admin > Accuracy (user request, 14 Dec 2026: "Can we add the accuracy
// tester inbuilt"). The run is eval/runner.js, the same code as `npm run eval`; this module starts it in the
// background in the server process and reports its progress.
//
//   GET  /api/modules/evalrun          cases (with tags and an estimated cost each), the cost cap, and the run going on
//   POST /api/modules/evalrun/run      { cases?: [id], tag?, model?, effort?, repeat?, concurrency?, label? }
//   POST /api/modules/evalrun/stop     stop starting new questions (only for a run in this process)
//
// Super admins only: a run spends money, and reported cases carry people's questions.
// One run at a time across the laptop and the server (the runner's MySQL named lock). eval.max_usd caps a run:
// a run whose estimate is above it is refused, and a run stops starting questions once it has spent it.
// Results go to eval_runs / eval_results (migration 015), which Admin > Accuracy already shows.
import { Router } from 'express';
import { appPool, getNumberSetting } from '../../appDb.js';
import { requireSuperAdmin } from '../auth/index.js';
import * as runner from '../../../eval/runner.js';

const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const EFFORTS = ['low', 'medium', 'high'];
const MAX_REPEAT = 5;
const NEEDS_015 = 'The accuracy test needs migration 015';

let state = null; // the run in this process: { runId, startedAt, startedBy, total, done, pass, fail, error, cost, inFlight, stopAsked, finished, ... }

let ready = false;
async function evalReady() {
  if (!ready) {
    const [r] = await appPool().query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('eval_runs','eval_results')");
    ready = Number(r[0].n) === 2;
  }
  return ready;
}

// A run started on the other machine (or a CLI run): progress is read from its rows.
async function elsewhere() {
  if (!(await runner.lockHeld())) return null;
  const [[run]] = await appPool().query('SELECT id, started_at, label, model, effort, cases_total FROM eval_runs WHERE finished_at IS NULL ORDER BY id DESC LIMIT 1');
  if (!run) return { elsewhere: true };
  const [counts] = await appPool().query('SELECT status, COUNT(*) AS n, SUM(cost_usd) AS usd FROM eval_results WHERE run_id = ? GROUP BY status', [run.id]);
  const by = Object.fromEntries(counts.map((c) => [c.status, Number(c.n)]));
  return {
    elsewhere: true, runId: run.id, startedAt: run.started_at, label: run.label, model: run.model, effort: run.effort, total: run.cases_total,
    done: counts.reduce((s, c) => s + Number(c.n), 0), pass: by.pass || 0, fail: by.fail || 0, error: by.error || 0,
    cost: counts.reduce((s, c) => s + Number(c.usd || 0), 0), inFlight: [],
  };
}

const publicState = () => state && {
  runId: state.runId, startedAt: state.startedAt, startedBy: state.startedBy, label: state.label, model: state.model, effort: state.effort,
  total: state.total, done: state.done, pass: state.pass, fail: state.fail, error: state.error, cost: state.cost, inFlight: [...state.inFlight],
  maxUsd: state.maxUsd, estimate: state.estimate, stopAsked: state.stopAsked, finished: state.finished, stopped: state.stopped, failure: state.failure,
};

const routes = Router();
routes.use(requireSuperAdmin);

routes.get('/', async (_req, res) => {
  try {
    if (!(await evalReady())) return res.json({ enabled: false, message: NEEDS_015 });
    const [cases, prices, maxUsd] = await Promise.all([runner.loadCases(), runner.pastCosts(), getNumberSetting('eval.max_usd', 5)]);
    const running = state && !state.finished ? publicState() : await elsewhere();
    res.json({
      enabled: true,
      maxUsd,
      maxConcurrency: runner.MAX_CONCURRENCY,
      maxRepeat: MAX_REPEAT,
      models: MODELS,
      efforts: EFFORTS,
      // Estimated cost of one ask of each case, per model choice ('router' = the model a person would get).
      cases: cases.map((c) => ({
        id: c.id, question: c.question, tags: c.tags || [], database: c.database, why: c.why || '',
        est: Object.fromEntries(['router', ...MODELS].map((m) => [m, runner.caseEstimate(prices, c.id, m === 'router' ? null : m)])),
      })),
      running,
      last: state?.finished ? publicState() : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

routes.post('/run', async (req, res) => {
  try {
    if (!(await evalReady())) return res.status(503).json({ error: NEEDS_015 });
    if (state && !state.finished) return res.status(409).json({ error: 'An accuracy test is already running.' });
    if (await runner.lockHeld()) return res.status(409).json({ error: 'An accuracy test is already running (here or on the other Prism server). Wait for it to finish.' });

    const b = req.body || {};
    const model = b.model ? String(b.model) : null;
    const effort = b.effort ? String(b.effort) : null;
    if (model && !MODELS.includes(model)) return res.status(400).json({ error: 'Unknown model' });
    if (effort && !EFFORTS.includes(effort)) return res.status(400).json({ error: 'Unknown effort' });
    const repeat = Math.floor(Number(b.repeat) || 1);
    if (repeat < 1 || repeat > MAX_REPEAT) return res.status(400).json({ error: `Repeats must be 1 to ${MAX_REPEAT}` });
    const concurrency = Math.min(runner.MAX_CONCURRENCY, Math.max(1, Math.floor(Number(b.concurrency) || runner.MAX_CONCURRENCY)));
    const ids = Array.isArray(b.cases) ? b.cases.map(String) : null;
    const tag = b.tag ? String(b.tag) : null;
    const cases = runner.selectCases(await runner.loadCases(), { ids, tag });
    if (!cases.length) return res.status(400).json({ error: 'No test questions match' });
    if (ids && cases.length !== new Set(ids).size) return res.status(400).json({ error: 'Some chosen test questions no longer exist; reload the page' });

    const maxUsd = await getNumberSetting('eval.max_usd', 5);
    const est = runner.estimate(await runner.pastCosts(), cases, { model, repeat });
    if (est > maxUsd) {
      return res.status(400).json({ error: `This run is estimated at $${est.toFixed(2)}, above the cap of $${maxUsd}. Choose fewer questions or repeats, or raise the cap in Accuracy test settings.` });
    }

    const who = req.user?.name || req.user?.email || 'a super admin';
    const label = (b.label ? String(b.label).trim() : '') || `Run in Prism by ${who}`;
    state = {
      runId: null, startedAt: new Date(), startedBy: who, label, model, effort, total: cases.length * repeat,
      done: 0, pass: 0, fail: 0, error: 0, cost: 0, inFlight: [], maxUsd, estimate: est, stopAsked: false, finished: false, stopped: null, failure: null,
    };
    const mine = state;
    runner.runEval({
      cases, model, effort, repeat, concurrency, label, maxUsd,
      onStart: ({ runId }) => { mine.runId = runId; },
      onAsk: (_id, t) => { mine.inFlight = [...t.inFlight]; },
      onResult: (_r, t) => Object.assign(mine, { done: t.done, pass: t.pass, fail: t.fail, error: t.error, cost: t.cost, inFlight: [...t.inFlight] }),
      shouldStop: () => mine.stopAsked,
    })
      .then((out) => {
        Object.assign(mine, { stopped: out.stopped, inFlight: [] });
        console.log(`[evalrun] run #${out.runId} by ${who}: ${out.totals.pass} passed, ${out.totals.fail} failed, ${out.totals.error} errors of ${out.totals.done}, $${out.totals.cost.toFixed(3)}${out.stopped ? ` (stopped: ${out.stopped})` : ''}`);
      })
      .catch((err) => { mine.failure = err.message; console.warn('[evalrun]', err.message); })
      .finally(() => { mine.finished = true; mine.inFlight = []; });
    // Wait a moment so the panel's first poll sees the run row (or a lock refusal) rather than nothing.
    await new Promise((r) => setTimeout(r, 300));
    res.status(202).json({ started: true, total: state.total, estimate: est, failure: mine.failure });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

routes.post('/stop', (_req, res) => {
  if (!state || state.finished) return res.status(404).json({ error: 'No accuracy test is running on this server' });
  state.stopAsked = true;
  res.json({ stopping: true });
});

export default { name: 'evalrun', order: 97, routes };
