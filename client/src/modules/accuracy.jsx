// Admin > Accuracy: what each eval run found (migration 015). Runs are started by a super admin from the
// "Run accuracy test" card at the top (evalRun.jsx, since 14 Dec 2026) or from the command line
// (`npm run eval --prefix server`); this page shows the pass rate per run, which test questions passed or
// failed in the latest runs, and for one run each answer with the checks it missed. A run in progress is
// reloaded as its results arrive.
import { Fragment, useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import ExpandableTable from './expandTable.jsx'
import RunAccuracyTest from './evalRun.jsx'

const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '')
const money = (v) => `$${Number(v || 0).toFixed(v >= 10 ? 2 : 3)}`
const modelName = (m) => (m ? m.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/^./, (c) => c.toUpperCase()) : 'Router')
const pct = (r) => (r.cases_total ? Math.round((100 * r.passed) / r.cases_total) : 0)
const MARK = { pass: '✓', fail: '✗', error: '!' }

function RunDetail({ id, version }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  useEffect(() => { setD(null); setError(''); setOpen(null) }, [id])
  useEffect(() => {
    let live = true
    fetch(`/api/modules/admin/evals/${id}`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not load'); return j })
      .then((j) => live && setD(j))
      .catch((e) => live && setError(e.message))
    return () => { live = false }
  }, [id, version])
  if (error) return <div className="error-text">{error}</div>
  if (!d) return <div className="muted small">Loading…</div>
  if (!d.results.length) return <div className="muted small">No answers checked yet.</div>
  return (
    <div className="admin-table-wrap q-table">
      <table className="rows">
        <thead><tr><th></th><th>Test question</th><th>What went wrong</th><th>Model</th><th>USD</th></tr></thead>
        <tbody>
          {d.results.map((r) => {
            const missed = r.error ? [r.error] : r.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`)
            return (
              <Fragment key={r.id}>
                <tr className={`q-row ${open === r.id ? 'on' : ''}`} tabIndex={0} onClick={() => setOpen(open === r.id ? null : r.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(open === r.id ? null : r.id) } }}>
                  <td className={`ev-mark ev-${r.status}`} aria-label={r.status}>{MARK[r.status]}</td>
                  <td><div className="q-text">{r.question}</div><div className="muted q-preview">{r.case_id} · {r.database_name}</div></td>
                  <td className="small">{missed.length ? missed.join(' · ') : <span className="muted">nothing</span>}</td>
                  <td className="q-model">{modelName(r.model)}</td>
                  <td className="num">{money(r.cost_usd)}</td>
                </tr>
                {open === r.id && (
                  <tr className="q-open"><td colSpan={5}><div className="q-detail">
                    <div className="q-block">
                      <div className="q-label">Checks</div>
                      <ul className="ev-checks">{r.checks.map((c, i) => <li key={i} className={c.ok ? 'ok' : 'bad'}>{c.ok ? '✓' : '✗'} {c.name}{c.detail && (!c.ok || /\d+\/\d+ found/.test(c.detail)) ? <span className="muted"> · {c.detail}</span> : null}</li>)}</ul>
                    </div>
                    <div className="q-block">
                      <div className="q-label">Prism's answer</div>
                      {r.answer?.trim()
                        ? <div className="q-answer markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ExpandableTable }}>{r.answer}</ReactMarkdown></div>
                        : <div className="muted small">No answer.</div>}
                    </div>
                    {r.expected.length > 0 && (
                      <details className="q-block">
                        <summary className="q-label">Expected (reference query result, {r.expected.length} rows)</summary>
                        <pre>{r.expected.slice(0, 40).map((row) => Object.values(row).join(' | ')).join('\n')}</pre>
                      </details>
                    )}
                    {r.queries.length > 0 && (
                      <details className="q-block">
                        <summary className="q-label">Queries Prism ran ({r.queries.length})</summary>
                        {r.queries.map((q, i) => <div key={i} className="q-query">{q.error && <div className="error-text small">failed: {q.error}</div>}<pre>{q.sql}</pre></div>)}
                      </details>
                    )}
                  </div></td></tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export default function AccuracyPanel({ canRun = false }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [run, setRun] = useState(null)
  const [version, setVersion] = useState(0) // bumps as a run in progress checks more answers
  const load = useCallback((pick) => {
    fetch('/api/modules/admin/evals')
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not load'); return j })
      .then((j) => { setData(j); setRun((cur) => pick ?? cur ?? j.runs[0]?.id ?? null); setVersion((v) => v + 1) })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => { load() }, [load])
  // While a run goes on, follow it: its row in the list and its answers below update as they come in.
  const [following, setFollowing] = useState({ id: null, done: -1 })
  const onProgress = (p) => {
    if (!p.runId || (p.runId === following.id && p.done === following.done)) return
    setFollowing({ id: p.runId, done: p.done })
    load(p.runId !== following.id ? p.runId : undefined)
  }
  const onFinished = (id) => { setFollowing({ id: null, done: -1 }); load(id || undefined) }

  if (error) return <section className="admin-card"><div className="error-text">{error}</div></section>
  if (!data) return <section className="admin-card"><div className="muted small">Loading…</div></section>
  if (!data.enabled) {
    return (
      <section className="admin-card">
        <h2>Accuracy</h2>
        <p className="note">This needs migration 015 (eval runs). Apply it with <code>npm run migrate --prefix server</code>, then run the accuracy test from here or with <code>npm run eval --prefix server</code>.</p>
      </section>
    )
  }

  // Each test question's results across the latest runs, newest first: shows which ones keep failing or flip.
  const recent = data.runs.slice(0, 10)
  const byCase = new Map()
  for (const c of data.cases) {
    if (!byCase.has(c.case_id)) byCase.set(c.case_id, new Map())
    const m = byCase.get(c.case_id)
    m.set(c.run_id, [...(m.get(c.run_id) || []), c.status])
  }
  const caseIds = [...byCase.keys()].sort()

  return (
    <>
      {canRun && <RunAccuracyTest onProgress={onProgress} onFinished={onFinished} />}
      <section className="admin-card">
        <h2>Accuracy runs</h2>
        <p className="note">
          Each run asks the test questions in <code>server/eval/cases.json</code>, and reported answers added to the eval set, through Prism the way a
          person would, and checks the answer against a query that works out the right figure from today's data. Run it after any change to the
          rules file, the prompt or the models{canRun ? ' (Run accuracy test, above)' : ''}, or with <code>npm run eval --prefix server</code>.
          A question costs about $0.03.
        </p>
        {!data.runs.length ? <div className="muted small">No runs yet.</div> : (
          <div className="admin-table-wrap"><table className="rows">
            <thead><tr><th>When</th><th>Label</th><th>Model</th><th className="num">Passed</th><th className="num">Failed</th><th className="num">Errors</th><th className="num">USD</th></tr></thead>
            <tbody>
              {data.runs.map((r) => (
                <tr key={r.id} className={`q-row ${run === r.id ? 'on' : ''}`} tabIndex={0} onClick={() => setRun(r.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setRun(r.id) } }}>
                  <td className="q-when">{when(r.started_at)}{!r.finished_at && <span className="pill">unfinished</span>}</td>
                  <td>{r.label || <span className="muted">#{r.id}</span>}{r.git_commit && <span className="muted small"> · {r.git_commit}</span>}</td>
                  <td>{modelName(r.model)}{r.effort && <span className="muted"> · {r.effort}</span>}</td>
                  <td className="num">{r.passed} / {r.cases_total} <span className="muted">({pct(r)}%)</span></td>
                  <td className="num">{r.failed}</td>
                  <td className="num">{r.errored}</td>
                  <td className="num">{money(r.cost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
      {caseIds.length > 0 && (
        <section className="admin-card">
          <h2>Test questions across the latest runs</h2>
          <p className="note">Newest run on the left. ✓ passed, ✗ wrong or incomplete answer, ! the run failed. A question that flips between ✓ and ✗ gets different answers to the same question.</p>
          <div className="admin-table-wrap"><table className="rows ev-grid">
            <thead><tr><th>Test question</th>{recent.map((r) => <th key={r.id} title={r.label || ''}>#{r.id}</th>)}</tr></thead>
            <tbody>
              {caseIds.map((id) => (
                <tr key={id}><td>{id}</td>{recent.map((r) => {
                  const s = byCase.get(id).get(r.id) || []
                  return <td key={r.id}>{s.map((x, i) => <span key={i} className={`ev-mark ev-${x}`}>{MARK[x]}</span>)}</td>
                })}</tr>
              ))}
            </tbody>
          </table></div>
        </section>
      )}
      {run && (
        <section className="admin-card">
          <h2>Run #{run}</h2>
          <p className="note">Failures first. Click a question to see Prism's answer, the expected figures and the queries it ran.</p>
          <RunDetail id={run} version={run === following.id ? version : 0} />
        </section>
      )}
    </>
  )
}
