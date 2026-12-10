// Admin > Accuracy > Nightly review (user request, 10 Dec 2026; server: modules/review, migration 019).
// Every night Prism checks the previous day's answers: free checks, then a model review of each answer against
// its own query results and the rules. Answers it thinks are wrong go into Reported answers; the mistakes become
// suggested rules here. A suggested rule changes nothing until a super admin approves it; approved rules are read
// by Prism before every answer, and can be edited or retired. Super admins only (it shows people's questions).
import { useCallback, useEffect, useState } from 'react'

const json = async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`); return j }
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(json)
const oneLine = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const money = (v) => `$${Number(v || 0).toFixed(2)}`
const dayName = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)
const VERDICT = { wrong: 'Wrong', doubtful: 'Doubtful', skipped: 'Not reviewed' }
const CHECK = {
  stopped: 'stopped', empty: 'no answer text', hollow: 'points to a table that is not there',
  query_failed: 'queries failed', query_timeout: 'queries timed out', untraced_figures: 'figures not in the results',
  rule_raz_comprehension: 'RAZ zeros averaged', rule_staff_table: 'old staff table', rule_text_dates: 'text dates compared',
  rule_budget_table: 'wrong budget table', rule_visits_helpdesk: 'visits from tickets', rule_consultant_copy: 'old consultant tables',
}

function RunDetail({ id }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    fetch(`/api/modules/review/runs/${id}`).then(json).then((j) => live && setD(j)).catch((e) => live && setError(e.message))
    return () => { live = false }
  }, [id])
  if (error) return <div className="error-text">{error}</div>
  if (!d) return <div className="muted small">Loading…</div>
  const c = d.counts
  return (
    <div className="rp-review">
      <div className="muted small">
        {c.ok || 0} fine · {c.doubtful || 0} doubtful · {c.wrong || 0} wrong{c.skipped ? ` · ${c.skipped} not reviewed` : ''}
        {d.run.note && <> · {d.run.note}</>}
      </div>
      {!d.reviews.length && <div className="muted small">Every answer reviewed was fine.</div>}
      {d.reviews.map((r) => (
        <div key={r.message_id} className="nr-item">
          <div className="rp-q">{oneLine(r.question, 200) || '(question not found)'}</div>
          <div className="muted small">
            <span className={`nr-verdict ${r.verdict}`}>{VERDICT[r.verdict] || r.verdict}</span>
            {r.confidence && <> · {r.confidence} confidence</>} · {r.database_name}
            {r.report_id ? <> · in Reported answers{r.report_status !== 'open' ? ` (${r.report_status === 'in_eval' ? 'in the eval set' : 'dismissed'})` : ''}</> : null}
          </div>
          {r.summary && <div className="small">{r.summary}</div>}
          {r.right_answer && <div className="small"><span className="q-label">Right answer, per the review:</span> {r.right_answer}</div>}
          {r.checks?.issues?.length > 0 && (
            <div className="muted small">Automatic checks: {r.checks.issues.map((i) => CHECK[i.kind] || i.kind).join(', ')}</div>
          )}
        </div>
      ))}
    </div>
  )
}

function Suggestion({ s, onChanged }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(s.title)
  const [text, setText] = useState(s.rule_text)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const act = async (body, what) => {
    setBusy(what); setError('')
    try { await post(`/api/modules/review/suggestions/${s.id}`, body); setEditing(false); onChanged() }
    catch (e) { setError(e.message) }
    finally { setBusy('') }
  }
  const approved = s.status === 'approved'
  return (
    <div className={`rp-row nr-sugg ${approved ? 'approved' : ''}`}>
      <div className="rp-review" style={{ paddingTop: 10 }}>
        {editing ? (
          <>
            <label className="rp-field"><span className="q-label">Title</span><input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label className="rp-field"><span className="q-label">The rule, as Prism will read it</span><textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} /></label>
          </>
        ) : (
          <>
            <div className="rp-q"><strong>{s.title}</strong>{approved && <span className="nr-tag">In use</span>}</div>
            <div className="nr-rule small">{s.rule_text}</div>
            {s.why && <div className="muted small">Why: {s.why}</div>}
            <div className="muted small">From {s.message_ids.length} answer{s.message_ids.length === 1 ? '' : 's'} · suggested {new Date(s.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
          </>
        )}
        {error && <div className="error-text">{error}</div>}
        <div className="fb-ask-actions">
          {editing ? (
            <>
              <button type="button" className="action-btn primary" disabled={!!busy || !text.trim()} onClick={() => act({ title, ruleText: text, ...(approved ? {} : { status: 'approved' }) }, 'save')}>
                {busy === 'save' ? 'Saving…' : approved ? 'Save' : 'Save and approve'}
              </button>
              <button type="button" className="type-btn" disabled={!!busy} onClick={() => { setEditing(false); setTitle(s.title); setText(s.rule_text) }}>Cancel</button>
            </>
          ) : approved ? (
            <>
              <button type="button" className="action-btn" disabled={!!busy} onClick={() => setEditing(true)}>Edit</button>
              <button type="button" className="type-btn" disabled={!!busy} onClick={() => act({ status: 'retired' }, 'retire')}>{busy === 'retire' ? 'Retiring…' : 'Retire (stop using it)'}</button>
            </>
          ) : (
            <>
              <button type="button" className="action-btn primary" disabled={!!busy} onClick={() => act({ status: 'approved' }, 'approve')}>{busy === 'approve' ? 'Approving…' : 'Approve'}</button>
              <button type="button" className="action-btn" disabled={!!busy} onClick={() => setEditing(true)}>Edit first</button>
              <button type="button" className="type-btn" disabled={!!busy} onClick={() => act({ status: 'dismissed' }, 'dismiss')}>{busy === 'dismiss' ? 'Dismissing…' : 'Dismiss'}</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default function NightlyReview() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const [date, setDate] = useState(() => new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10))
  const [starting, setStarting] = useState(false)

  const load = useCallback(() => fetch('/api/modules/review').then(json).then(setData).catch((e) => setError(e.message)), [])
  useEffect(() => { load() }, [load])
  // While a run is going, look again every 10 s.
  const busy = data?.running || data?.runs?.some((r) => r.status === 'running')
  useEffect(() => {
    if (!busy) return
    const t = setInterval(load, 10e3)
    return () => clearInterval(t)
  }, [busy, load])

  if (data && !data.enabled) {
    return <section className="admin-card"><h2>Nightly review</h2><p className="note">Prism checks each day's answers overnight once migration 019 is applied.</p></section>
  }
  const start = async () => {
    setStarting(true); setError('')
    try { await post('/api/modules/review/run', { date }); await load() }
    catch (e) { setError(e.message) }
    finally { setStarting(false) }
  }
  const openSugg = data?.suggestions?.filter((s) => s.status === 'open') || []
  const inUse = data?.suggestions?.filter((s) => s.status === 'approved') || []

  return (
    <section className="admin-card">
      <h2>Nightly review</h2>
      <p className="note">
        Every night at 1:30 am Prism checks the previous day's answers. Automatic checks look for failed queries, empty answers, known rule breaks and figures that are in none of the results. A model then reads each answer against its own query results and the rules.
        Answers it thinks are wrong go into Reported answers. The mistakes become suggested rules below, and a rule changes nothing until you approve it.
        {data && !data.nightly && <strong> The nightly run is switched off (review.nightly = 0).</strong>}
      </p>
      {error && <div className="error-text">{error}</div>}
      {!data && !error && <div className="muted small">Loading…</div>}

      {data && (
        <>
          <h3 className="nr-h">Suggested rules {openSugg.length > 0 && <span className="nr-count">{openSugg.length}</span>}</h3>
          {!openSugg.length && <div className="muted small">No suggestions waiting.</div>}
          {openSugg.map((s) => <Suggestion key={s.id} s={s} onChanged={load} />)}

          {inUse.length > 0 && (
            <>
              <h3 className="nr-h">Rules in use from the review</h3>
              <p className="note">Prism reads these before every answer, after the rules file.</p>
              {inUse.map((s) => <Suggestion key={s.id} s={s} onChanged={load} />)}
            </>
          )}

          <h3 className="nr-h">Runs</h3>
          <div className="fb-ask-actions">
            <input type="date" className="nr-date" value={date} max={istToday()} onChange={(e) => setDate(e.target.value)} aria-label="Day to review" />
            <button type="button" className="action-btn" disabled={starting || !!busy || !date} onClick={start}>
              {busy ? `Reviewing ${data.running || ''}…` : starting ? 'Starting…' : 'Review this day now'}
            </button>
            <span className="muted small">About a cent per answer. A day already reviewed is reviewed again, and its results are replaced.</span>
          </div>
          {!data.runs.length && <div className="muted small">No runs yet.</div>}
          {data.runs.map((r) => (
            <div key={r.id} className={`rp-row ${open === r.id ? 'on' : ''}`}>
              <button type="button" className="rp-head" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id} disabled={r.status === 'running'}>
                <span className="rp-q">
                  {dayName(r.date)}: {r.answers_checked} of {r.answers_total} answers, <strong>{r.flagged} flagged</strong>
                  {r.suggestions ? `, ${r.suggestions} rule${r.suggestions === 1 ? '' : 's'} suggested` : ''}
                </span>
                <span className="muted small">
                  {r.status === 'running' ? 'Running…' : r.status === 'failed' ? `Failed: ${oneLine(r.note, 120)}` : 'Done'} · {money(r.cost_usd)}
                  {r.model && <> · {r.model}</>}
                </span>
              </button>
              {open === r.id && <RunDetail id={r.id} />}
            </div>
          ))}
        </>
      )}
    </section>
  )
}
