// Admin > Accuracy > Reported answers (user request, 9 Dec 2026; server: modules/reports, migration 018).
// Answers someone said were wrong: from a thumbs down, or marked by a super admin in Admin > Questions. A super
// admin writes the right answer, a reference query that works it out from the data (tested here, under the
// same rules as Prism's own queries), and adds the question to the eval set, so `npm run eval` checks it from
// then on. Super admins only.
import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import ExpandableTable from './expandTable.jsx'

const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '')
const oneLine = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const STATUS = { open: 'To review', in_eval: 'In the eval set', dismissed: 'Dismissed' }
const json = async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`); return j }
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(json)
const isNum = (v) => v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v))

function ResultTable({ rows }) {
  if (!rows?.length) return <div className="muted small">No rows.</div>
  const cols = Object.keys(rows[0])
  return (
    <div className="admin-table-wrap">
      <table className="rows">
        <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{rows.slice(0, 20).map((r, i) => <tr key={i}>{cols.map((c) => <td key={c} className={isNum(r[c]) ? 'num' : ''}>{String(r[c] ?? '')}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function Review({ id, reasons, onChanged }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState(null)
  const [test, setTest] = useState(null)
  const [busy, setBusy] = useState('')
  const [saved, setSaved] = useState('')

  useEffect(() => {
    let live = true
    setD(null); setError(''); setTest(null); setSaved('')
    fetch(`/api/modules/reports/${id}`).then(json).then((j) => {
      if (!live) return
      const r = j.report
      setD(j)
      setForm({
        question: r.question || '',
        clarifyReply: r.case_extra?.clarify_reply || '',
        correctAnswer: r.correct_answer || '',
        referenceSql: r.reference_sql || '',
        labelColumn: r.expect?.label_column || '',
        includes: (r.case_extra?.includes || []).join(', '),
      })
    }).catch((e) => live && setError(e.message))
    return () => { live = false }
  }, [id])

  if (error && !d) return <div className="q-detail"><div className="error-text">{error}</div></div>
  if (!d || !form) return <div className="q-detail"><div className="muted small">Loading…</div></div>
  const r = d.report
  const set = (k) => (e) => { setForm({ ...form, [k]: e.target.value }); setSaved('') }
  const columns = test?.rows?.[0] ? Object.keys(test.rows[0]) : []

  const runTest = async () => {
    setBusy('test'); setError(''); setTest(null)
    try { setTest(await post('/api/modules/reports/test-sql', { database: r.database_name, sql: form.referenceSql })) }
    catch (e) { setError(e.message) }
    finally { setBusy('') }
  }
  const save = async (status) => {
    setBusy(status || 'save'); setError(''); setSaved('')
    try {
      await post(`/api/modules/reports/${id}`, {
        status: status || r.status,
        question: form.question,
        clarifyReply: form.clarifyReply,
        correctAnswer: form.correctAnswer,
        referenceSql: form.referenceSql,
        expect: form.referenceSql.trim() ? (form.labelColumn ? { label_column: form.labelColumn } : {}) : null,
        extra: { includes: form.includes },
      })
      setSaved(status === 'in_eval' ? 'Added to the eval set. npm run eval will ask it from now on.' : status === 'dismissed' ? 'Dismissed.' : status === 'open' ? 'Moved back to review.' : 'Saved.')
      onChanged?.()
      setD({ ...d, report: { ...r, status: status || r.status } })
    } catch (e) { setError(e.message) }
    finally { setBusy('') }
  }

  return (
    <div className="q-detail rp-review">
      <div className="muted small">
        {r.source === 'feedback' ? 'Thumbs down from the person who asked' : r.source === 'nightly' ? 'Found by the nightly review' : 'Marked wrong by a super admin'} · {when(r.created_at)} · {r.database_name}
        {r.reason && <> · <b>{reasons?.[r.reason] || r.reason}</b></>}
      </div>
      {r.comment?.length > 160 && <div className="rp-comment">“{r.comment}”</div>}
      <details className="q-block">
        <summary className="q-label">The answer that was reported</summary>
        <div className="q-answer markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ExpandableTable }}>{r.answer || ''}</ReactMarkdown></div>
      </details>
      {d.queries?.length > 0 && (
        <details className="q-block">
          <summary className="q-label">Queries it ran ({d.queries.length})</summary>
          {d.queries.map((q, i) => <div key={i} className="q-query"><div className="muted small">{q.error ? <span className="error-text">failed: {q.error}</span> : `${q.row_count ?? 0} rows`}</div><pre>{q.sql_text}</pre></div>)}
        </details>
      )}

      <label className="rp-field">
        <span className="q-label">Question for the eval set</span>
        <textarea rows={2} value={form.question} onChange={set('question')} />
        <span className="muted small">Asked on its own, in a new chat. If it was a follow-up ("and for Pune?"), write it out in full.</span>
      </label>
      <label className="rp-field">
        <span className="q-label">Reply to Prism's clarifying questions (optional)</span>
        <textarea rows={2} value={form.clarifyReply} onChange={set('clarifyReply')} placeholder="Academic year: 2026-2027" />
      </label>
      <label className="rp-field">
        <span className="q-label">The right answer, in words</span>
        <textarea rows={2} value={form.correctAnswer} onChange={set('correctAnswer')} placeholder="Pune 7,724, Mumbai 5,105, Nagpur 2,061 students sat MOY 2026-2027" />
      </label>
      <div className="rp-field">
        <span className="q-label">Reference query (one SELECT that works out the right answer)</span>
        <textarea className="rp-sql" rows={5} value={form.referenceSql} onChange={set('referenceSql')} spellCheck={false}
          placeholder={`SELECT city, COUNT(*) AS students FROM ... GROUP BY city`} />
        <div className="fb-ask-actions">
          <button type="button" className="action-btn" disabled={!form.referenceSql.trim() || busy} onClick={runTest}>{busy === 'test' ? 'Running…' : 'Test query'}</button>
          <span className="muted small">Runs on {r.database_name} with the same rules as Prism's own queries. It runs again at every eval, so the right answer follows the data.</span>
        </div>
        {test && <><div className="muted small">{test.rowCount} rows{test.truncated ? ' (first 50 shown)' : ''} · {test.ms} ms</div><ResultTable rows={test.rows} /></>}
        {columns.length > 1 && (
          <label className="rp-inline">
            <span className="muted small">Column that names each row (its figures must appear on the same line of the answer)</span>
            <select value={form.labelColumn} onChange={set('labelColumn')}>
              <option value="">None: the figures may appear anywhere</option>
              {columns.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
      </div>
      <label className="rp-field">
        <span className="q-label">Words the right answer must contain (optional, comma separated)</span>
        <input value={form.includes} onChange={set('includes')} placeholder="historical_employees, fewer than 5" />
      </label>

      {error && <div className="error-text">{error}</div>}
      {saved && <div className="ok-text small">{saved}</div>}
      <div className="fb-ask-actions">
        {r.status !== 'in_eval' && <button type="button" className="action-btn primary" disabled={!!busy} onClick={() => save('in_eval')}>{busy === 'in_eval' ? 'Checking…' : 'Add to eval set'}</button>}
        <button type="button" className="action-btn" disabled={!!busy} onClick={() => save()}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
        {r.status !== 'dismissed' && <button type="button" className="type-btn" disabled={!!busy} onClick={() => save('dismissed')}>{r.status === 'in_eval' ? 'Take out of eval set' : 'Dismiss (answer was right)'}</button>}
        {r.status === 'dismissed' && <button type="button" className="type-btn" disabled={!!busy} onClick={() => save('open')}>Review again</button>}
      </div>
    </div>
  )
}

export default function ReportsPanel() {
  const [status, setStatus] = useState('open')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    setError('')
    fetch(`/api/modules/reports?status=${status}`).then(json).then((j) => live && setData(j)).catch((e) => live && setError(e.message))
    return () => { live = false }
  }, [status, tick])

  if (data && !data.enabled) {
    return <section className="admin-card"><h2>Reported answers</h2><p className="note">Answers people say are wrong are collected here once migration 018 is applied.</p></section>
  }
  const rows = data?.reports || []
  return (
    <section className="admin-card">
      <h2>Reported answers</h2>
      <p className="note">Answers someone said were wrong: a thumbs down from the person who asked, marked wrong in Questions, or found by the nightly review. Write the right answer and a query that works it out, then add it to the eval set so every later run checks that Prism gets it right. Super admins only.</p>
      <div className="rp-tabs" role="tablist">
        {Object.entries(STATUS).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={status === k} className={`type-btn ${status === k ? 'on' : ''}`} onClick={() => { setOpen(null); setStatus(k) }}>
            {label}{data?.counts?.[k] ? ` (${data.counts[k]})` : ''}
          </button>
        ))}
      </div>
      {error && <div className="error-text">{error}</div>}
      {!data && !error && <div className="muted small">Loading…</div>}
      {data && !rows.length && <div className="muted small">{status === 'open' ? 'Nothing to review.' : 'None.'}</div>}
      {rows.map((r) => (
        <div key={r.id} className={`rp-row ${open === r.id ? 'on' : ''}`}>
          <button type="button" className="rp-head" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
            <span className="rp-q">{oneLine(r.question, 150) || '(question not found)'}</span>
            <span className="muted small">
              {r.asked_name || r.asked_email || 'someone'} · {when(r.created_at)} · {r.database_name}
              {r.reason && <> · {data.reasons?.[r.reason] || r.reason}</>}
              {r.source === 'admin' && <> · marked by {r.reported_name || r.reported_email}</>}
              {r.source === 'nightly' && <> · found by the nightly review</>}
              {r.status === 'in_eval' && <> · {r.has_sql ? 'checked by query' : 'checked by words'}</>}
            </span>
            {r.comment && <span className="rp-comment small">“{oneLine(r.comment, 160)}”</span>}
          </button>
          {open === r.id && <Review id={r.id} reasons={data.reasons} onChanged={() => setTick((t) => t + 1)} />}
        </div>
      ))}
    </section>
  )
}

// "Mark as wrong" in Admin > Questions: files a report for an answer, which then appears above.
export function MarkWrong({ messageId, rating }) {
  const [openForm, setOpenForm] = useState(false)
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const [state, setState] = useState('')
  const [error, setError] = useState('')
  const send = async (e) => {
    e.preventDefault()
    setState('busy'); setError('')
    try { await post('/api/modules/reports', { messageId, reason: reason || undefined, comment: comment.trim() || undefined }); setState('done'); setOpenForm(false) }
    catch (err) { setError(err.message); setState('') }
  }
  if (state === 'done') return <div className="ok-text small">Reported. Review it in Accuracy &gt; Reported answers.</div>
  if (!openForm) {
    return (
      <div className="fb-ask-actions">
        <button type="button" className="action-btn" onClick={() => setOpenForm(true)}>Mark as wrong</button>
        {rating === -1 && <span className="muted small">The person who asked gave this a thumbs down; it is already in Accuracy &gt; Reported answers.</span>}
      </div>
    )
  }
  return (
    <form className="fb-ask" onSubmit={send}>
      <div className="fb-ask-title">What is wrong with this answer?</div>
      <div className="fb-reasons">
        {[['wrong_number', 'A figure is wrong'], ['wrong_data', 'Wrong data'], ['misunderstood', 'Misunderstood'], ['incomplete', 'Something missing'], ['other', 'Other']].map(([k, label]) => (
          <button key={k} type="button" className={`fb-chip ${reason === k ? 'on' : ''}`} aria-pressed={reason === k} onClick={() => setReason(reason === k ? '' : k)}>{label}</button>
        ))}
      </div>
      <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What is wrong, and the right figure if you know it" />
      {error && <div className="error-text small">{error}</div>}
      <div className="fb-ask-actions">
        <button type="submit" className="action-btn primary" disabled={state === 'busy'}>{state === 'busy' ? 'Saving…' : 'Report'}</button>
        <button type="button" className="type-btn" onClick={() => setOpenForm(false)}>Cancel</button>
      </div>
    </form>
  )
}
