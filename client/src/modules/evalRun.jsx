// Admin > Accuracy > Run accuracy test (user request, 14 Dec 2026: "Can we add the accuracy tester inbuilt").
// Super admins choose which test questions to ask (all, one topic, or ticked ones), optionally a fixed model,
// effort and repeats, see the estimated cost, and start the run. It runs on the server in the background
// (server: modules/evalrun, the same code as `npm run eval`); this panel polls its progress and, when it ends,
// hands the run's id to the Accuracy page, which shows each question's result.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const json = async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`); return j }
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(json)
const money = (v) => `$${Number(v || 0).toFixed(2)}`
const modelName = (m) => m.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/^./, (c) => c.toUpperCase())

export default function RunAccuracyTest({ onProgress, onFinished }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState('tag') // all | tag | pick
  const [tag, setTag] = useState('')
  const [picked, setPicked] = useState(() => new Set())
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const [repeat, setRepeat] = useState(1)
  const [concurrency, setConcurrency] = useState(2)
  const [label, setLabel] = useState('')
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const lastRun = useRef(null)

  const load = useCallback(() => fetch('/api/modules/evalrun').then(json).then((j) => { setD(j); setError(''); return j }).catch((e) => setError(e.message)), [])
  useEffect(() => { load() }, [load])

  const running = d?.running || null
  // Poll while a run is going; tell the page when results arrive and when it ends.
  useEffect(() => {
    if (!running) return undefined
    lastRun.current = running.runId ?? lastRun.current
    const t = setInterval(async () => {
      const j = await load()
      if (!j) return
      if (j.running) { onProgress?.(j.running); lastRun.current = j.running.runId ?? lastRun.current }
      else { setStopping(false); onFinished?.(j.last?.runId ?? lastRun.current) }
    }, 3000)
    return () => clearInterval(t)
  }, [running?.runId, !!running]) // eslint-disable-line react-hooks/exhaustive-deps

  // While idle, look now and then for a run started by someone else (or on the other server).
  useEffect(() => {
    if (running) return undefined
    const t = setInterval(async () => { const j = await load(); if (j?.running) onProgress?.(j.running) }, 15000)
    return () => clearInterval(t)
  }, [!!running]) // eslint-disable-line react-hooks/exhaustive-deps

  const tags = useMemo(() => {
    const n = new Map()
    for (const c of d?.cases || []) for (const t of c.tags) n.set(t, (n.get(t) || 0) + 1)
    return [...n.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [d])

  if (error && !d) return <section className="admin-card"><h2>Run accuracy test</h2><div className="error-text">{error}</div></section>
  if (!d) return <section className="admin-card"><h2>Run accuracy test</h2><div className="muted small">Loading…</div></section>
  if (!d.enabled) return null // the Accuracy page already says migration 015 is needed

  const topic = tag || tags[0]?.[0] || ''
  const chosen = mode === 'all' ? d.cases : mode === 'tag' ? d.cases.filter((c) => c.tags.includes(topic)) : d.cases.filter((c) => picked.has(c.id))
  const priceKey = model || 'router'
  const est = chosen.reduce((s, c) => s + (c.est[priceKey] ?? 0.05), 0) * repeat
  const overCap = est > d.maxUsd
  const answers = chosen.length * repeat

  const start = async () => {
    setStarting(true); setError('')
    try {
      const body = { model: model || null, effort: effort || null, repeat, concurrency, label: label.trim() || null }
      if (mode === 'tag') body.tag = topic
      if (mode === 'pick') body.cases = [...picked]
      const r = await post('/api/modules/evalrun/run', body)
      if (r.failure) throw new Error(r.failure)
      await load()
    } catch (e) { setError(e.message) } finally { setStarting(false) }
  }
  const stop = async () => { setStopping(true); try { await post('/api/modules/evalrun/stop') } catch (e) { setError(e.message); setStopping(false) } }
  const toggle = (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <section className="admin-card">
      <h2>Run accuracy test</h2>
      <p className="note">
        Asks test questions through Prism the way a person would and checks each answer against the right figure worked out from today's data.
        The run happens on the server: you can leave this page and come back. Its model calls and queries are not counted as anyone's usage or credit.
        One test runs at a time, here or on the other Prism server, with at most two questions at once.
      </p>

      {running ? (
        <div className="er-progress" aria-live="polite">
          <div className="er-bar" role="progressbar" aria-valuemin={0} aria-valuemax={running.total} aria-valuenow={running.done}>
            <span style={{ width: `${running.total ? (100 * running.done) / running.total : 0}%` }} />
          </div>
          <div className="small">
            {running.done} of {running.total} answers checked
            {' · '}<span className="ev-pass">{running.pass} passed</span>
            {' · '}<span className="ev-fail">{running.fail} failed</span>
            {running.error ? <> · <span className="ev-error">{running.error} errors</span></> : null}
            {' · '}{money(running.cost)} spent{running.maxUsd ? ` of ${money(running.maxUsd)} cap` : ''}
          </div>
          <div className="muted small">
            {running.elsewhere ? 'Started on the other Prism server or from the command line.' : `Started by ${running.startedBy}.`}
            {running.runId ? ` Run #${running.runId}.` : ''}
            {running.inFlight?.length ? ` Asking now: ${running.inFlight.join(', ')}.` : ''}
            {running.stopAsked ? ' Stopping after the questions already being asked…' : ''}
          </div>
          {!running.elsewhere && (
            <div className="fb-ask-actions">
              <button type="button" className="action-btn" onClick={stop} disabled={stopping || running.stopAsked}>{stopping || running.stopAsked ? 'Stopping…' : 'Stop'}</button>
            </div>
          )}
        </div>
      ) : (
        <div className="er-form">
          {d.last && (
            <div className={`small ${d.last.failure ? 'error-text' : 'muted'}`}>
              {d.last.failure
                ? `The last test could not run: ${d.last.failure}`
                : `Last test${d.last.runId ? ` (#${d.last.runId})` : ''}: ${d.last.pass} passed, ${d.last.fail} failed${d.last.error ? `, ${d.last.error} errors` : ''} of ${d.last.done}, ${money(d.last.cost)}${d.last.stopped === 'cap' ? ', stopped at the cost cap' : d.last.stopped === 'asked' ? ', stopped by hand' : ''}.`}
            </div>
          )}
          <fieldset className="er-which">
            <legend className="q-label">Which questions</legend>
            <label><input type="radio" name="er-mode" checked={mode === 'all'} onChange={() => setMode('all')} /> All ({d.cases.length})</label>
            <label>
              <input type="radio" name="er-mode" checked={mode === 'tag'} onChange={() => setMode('tag')} /> One topic{' '}
              <select value={topic} onChange={(e) => { setTag(e.target.value); setMode('tag') }} aria-label="Topic">
                {tags.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
              </select>
            </label>
            <label><input type="radio" name="er-mode" checked={mode === 'pick'} onChange={() => setMode('pick')} /> Chosen questions ({picked.size})</label>
          </fieldset>
          {mode === 'pick' && (
            <div className="er-cases">
              {d.cases.map((c) => (
                <label key={c.id} className="er-case" title={c.why}>
                  <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
                  <span>
                    <span className="er-q">{c.question}</span>
                    <span className="muted small"> {c.id} · {c.database} · ~{c.est[priceKey] < 0.005 ? '<$0.01' : money(c.est[priceKey])}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="er-options">
            <label className="rp-field">
              <span className="q-label">Model</span>
              <select value={model} onChange={(e) => setModel(e.target.value)}>
                <option value="">As people get it (router)</option>
                {d.models.map((m) => <option key={m} value={m}>{modelName(m)} for every question</option>)}
              </select>
            </label>
            <label className="rp-field">
              <span className="q-label">Effort</span>
              <select value={effort} onChange={(e) => setEffort(e.target.value)}>
                <option value="">As set</option>
                {d.efforts.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
            <label className="rp-field">
              <span className="q-label">Ask each</span>
              <select value={repeat} onChange={(e) => setRepeat(Number(e.target.value))}>
                {Array.from({ length: d.maxRepeat }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? 'once' : `${n} times`}</option>)}
              </select>
            </label>
            <label className="rp-field">
              <span className="q-label">At once</span>
              <select value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))}>
                {Array.from({ length: d.maxConcurrency }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="rp-field er-label">
              <span className="q-label">Label (optional)</span>
              <input value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. after the budget rule change" />
            </label>
          </div>
          <div className="fb-ask-actions">
            <button type="button" className="action-btn er-go" onClick={start} disabled={starting || !answers || overCap}>
              {starting ? 'Starting…' : `Run accuracy test (≈ ${money(est)})`}
            </button>
            <span className={`small ${overCap ? 'error-text' : 'muted'}`}>
              {answers} answer{answers === 1 ? '' : 's'} to check
              {model ? `, all by ${modelName(model)}` : ''}. Estimated {money(est)} from earlier runs of the same questions
              {overCap ? `: above the ${money(d.maxUsd)} cap. Choose fewer, or raise the cap in Accuracy test settings.` : ` (cap ${money(d.maxUsd)}).`}
              {repeat > 1 ? ' Repeats show whether the same question gets the same answer.' : ''}
            </span>
          </div>
        </div>
      )}
      {error && <div className="error-text">{error}</div>}
    </section>
  )
}
