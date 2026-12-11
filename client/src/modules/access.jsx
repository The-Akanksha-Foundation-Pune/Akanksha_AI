import { useEffect, useState } from 'react'

// Admin > Access: give someone access. People are picked from the employee directory by team, then name
// (same flow as Alumni Connect); the server copies their details from the directory. Without a directory
// the form takes a typed work email instead.
const ROLE_HELP = {
  viewer: 'Viewer: can ask questions, with the smallest prompt and credit allowance.',
  analyst: 'Analyst: can ask questions, with the standard prompt and credit allowance.',
  admin: 'Admin: no limits, and can open this Admin page.',
}

// ---- Which databases and tables a person can ask about (user request, 11 Dec 2026) ----
// value: null = not chosen yet, 'all' = every database and table, or { database: '*' | [table, ...] }.
export const describeAccess = (v) => {
  if (v == null || v === 'all') return 'Everything'
  const dbs = Object.keys(v)
  if (!dbs.length) return 'Nothing'
  const part = dbs.some((d) => v[d] !== '*')
  return `${dbs.length} database${dbs.length === 1 ? '' : 's'}${part ? ', some tables' : ''}`
}
export const accessDetail = (v) => (v == null || v === 'all' ? 'All databases and tables'
  : Object.entries(v).map(([d, t]) => `${d}: ${t === '*' ? 'all tables' : t.join(', ')}`).join('\n'))

function TableChoice({ db, chosen, onChange }) {
  const [tables, setTables] = useState(null)
  const [find, setFind] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let on = true
    fetch(`/api/chat/tables?db=${encodeURIComponent(db)}`).then((r) => r.json())
      .then((d) => { if (on) { if (d.error) setError(d.error); setTables((d.tables || []).map((t) => t.name)) } })
      .catch((e) => on && setError(e.message))
    return () => { on = false }
  }, [db])
  if (error) return <div className="error-text small">{error}</div>
  if (!tables) return <div className="muted small">Loading tables…</div>
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = tables.filter((t) => words.every((w) => t.toLowerCase().includes(w)))
  const has = new Set(chosen)
  const toggle = (t) => onChange(has.has(t) ? chosen.filter((x) => x !== t) : [...chosen, t])
  return (
    <div className="data-tables">
      <div className="data-tables-head">
        {tables.length > 12 && <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a table…" aria-label={`Find a table in ${db}`} />}
        <span className="hint">{chosen.length} of {tables.length} chosen</span>
        <button type="button" className="link-btn" onClick={() => onChange([...new Set([...chosen, ...shown])])}>Tick {find ? 'these' : 'all'}</button>
        <button type="button" className="link-btn" onClick={() => onChange(chosen.filter((t) => !shown.includes(t)))}>Untick {find ? 'these' : 'all'}</button>
      </div>
      <div className="data-tables-list">
        {shown.map((t) => <label key={t}><input type="checkbox" checked={has.has(t)} onChange={() => toggle(t)} /> {t}</label>)}
        {!shown.length && <span className="muted small">No table matches.</span>}
      </div>
    </div>
  )
}

export function DataAccessPicker({ value, onChange, databases, locked }) {
  const all = value === 'all'
  const custom = value && typeof value === 'object' ? value : null
  if (locked) return <div className="data-access"><div className="data-access-title">Data this person can use</div><div className="note">Admins can use every database and table.</div></div>
  const setDb = (name, v) => { const next = { ...(custom || {}) }; if (v === undefined) delete next[name]; else next[name] = v; onChange(next) }
  return (
    <div className="data-access">
      <div className="data-access-title">Data this person can use</div>
      <div className="data-access-modes">
        <label><input type="radio" name="data-access-mode" checked={all} onChange={() => onChange('all')} /> All databases and tables</label>
        <label><input type="radio" name="data-access-mode" checked={!!custom} onChange={() => onChange(custom || {})} /> Only the databases and tables I tick</label>
      </div>
      {custom && (
        <div className="data-dbs">
          {(databases || []).map((d) => {
            const v = custom[d.name]
            const on = v !== undefined
            return (
              <div key={d.name} className={`data-db${on ? ' on' : ''}`}>
                <div className="data-db-row">
                  <label><input type="checkbox" checked={on} onChange={(e) => setDb(d.name, e.target.checked ? '*' : undefined)} /> {d.name}</label>
                  {on && (
                    <span className="data-db-scope">
                      <label><input type="radio" name={`scope-${d.name}`} checked={v === '*'} onChange={() => setDb(d.name, '*')} /> All tables</label>
                      <label><input type="radio" name={`scope-${d.name}`} checked={v !== '*'} onChange={() => setDb(d.name, [])} /> Choose tables</label>
                    </span>
                  )}
                </div>
                {on && v !== '*' && <TableChoice db={d.name} chosen={v} onChange={(list) => setDb(d.name, list)} />}
              </div>
            )
          })}
          {!databases?.length && <div className="muted small">No databases to choose from.</div>}
        </div>
      )}
    </div>
  )
}

// Why the choice cannot be saved yet, or '' when it can.
export function accessProblem(value) {
  if (value == null) return 'Choose which data this person can use.'
  if (value === 'all') return ''
  const dbs = Object.keys(value)
  if (!dbs.length) return 'Tick at least one database.'
  const empty = dbs.find((d) => value[d] !== '*' && !value[d].length)
  return empty ? `Tick at least one table in ${empty}, or choose all tables.` : ''
}

// Change the data of someone who already has access.
export function EditDataAccess({ person, databases, onClose, onSaved }) {
  const [value, setValue] = useState(person.data_access || 'all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const problem = accessProblem(value)
  const save = async () => {
    setBusy(true); setError('')
    try {
      const r = await fetch(`/api/modules/auth/users/${person.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ access: value }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not save')
      onSaved?.(); onClose()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Data ${person.name || person.email} can use`}>
        <div className="modal-head"><h2>{person.name || person.email}</h2></div>
        <DataAccessPicker value={value} onChange={setValue} databases={databases} />
        {problem && <div className="hint">{problem}</div>}
        {error && <div className="error-text small">{error}</div>}
        <div className="settings-actions">
          <button type="button" className="action-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="action-btn primary" onClick={save} disabled={busy || !!problem}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  )
}

export default function GiveAccess({ users, roles, domain = 'akanksha.org', databases, onChanged }) {
  const [teams, setTeams] = useState(null) // null = loading, false = no directory
  const [team, setTeam] = useState('')
  const [members, setMembers] = useState([])
  const [loadingMembers, setLoadingMembers] = useState(false)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState('analyst')
  const [access, setAccess] = useState(null) // null until the admin chooses; see the effect below for the defaults
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    fetch('/api/modules/auth/directory/teams').then((r) => r.json()).then((d) => setTeams(d.available ? d.teams : false)).catch(() => setTeams(false))
  }, [])

  useEffect(() => {
    if (!team) { setMembers([]); return }
    setLoadingMembers(true)
    fetch(`/api/modules/auth/directory/members?team=${encodeURIComponent(team)}`).then((r) => r.json())
      .then((d) => setMembers(d.members || [])).catch(() => setMembers([])).finally(() => setLoadingMembers(false))
  }, [team])

  // What is ticked when a person is picked: what they already have; everything for a developer (marked
  // "Developer" in the staff directory, the same list Kaleidoscope uses); nothing yet for anyone else, so the
  // admin has to choose.
  useEffect(() => {
    const u = (users || []).find((x) => String(x.email).toLowerCase() === email.toLowerCase())
    if (u) setAccess(u.data_access || 'all')
    else setAccess(members.find((m) => m.email === email)?.developer ? 'all' : null)
  }, [email]) // eslint-disable-line react-hooks/exhaustive-deps

  const have = new Map((users || []).map((u) => [String(u.email).toLowerCase(), u]))
  const existing = have.get(email.toLowerCase())
  const directory = Array.isArray(teams)
  const picked = members.find((m) => m.email === email)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError(''); setNote('')
    try {
      const r = await fetch('/api/modules/auth/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, name, role, access: role === 'admin' ? 'all' : access }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not give access')
      setNote(`${d.name} now has ${d.role} access${role === 'admin' ? '' : ` to ${describeAccess(access).toLowerCase()}`}.`)
      setEmail(''); setName('') // keep the team: admins usually add several people from one team
      onChanged?.()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  const problem = role === 'admin' ? '' : accessProblem(access)
  const status = (m) => { const u = have.get(m.email); return u ? ` (${u.is_active ? `has ${u.role} access` : 'access removed'})` : '' }

  return (
    <form className="access-form" onSubmit={submit}>
      <div className="access-fields">
        {directory ? (
          <>
            <label>Team
              <select value={team} onChange={(e) => { setTeam(e.target.value); setEmail('') }} required>
                <option value="">Select a team…</option>
                {teams.map((t) => <option key={t.team} value={t.team}>{t.team} ({t.members})</option>)}
              </select>
            </label>
            <label>Team member
              <select value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!team || loadingMembers}>
                <option value="">{!team ? 'Choose a team first' : loadingMembers ? 'Loading…' : 'Select a person…'}</option>
                {members.map((m) => <option key={m.email} value={m.email}>{m.name}{m.designation ? ` · ${m.designation}` : ''}{status(m)}</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            <label>Work email
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={`name@${domain}`} required disabled={teams === null} />
            </label>
            <label>Name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} disabled={teams === null} />
            </label>
          </>
        )}
        <label>Role
          <select value={role} onChange={(e) => setRole(e.target.value)} required>
            {roles.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <button type="submit" className="action-btn primary" disabled={busy || !email || !!problem}>{busy ? 'Saving…' : existing ? 'Update access' : 'Give access'}</button>
      </div>
      {email && <DataAccessPicker value={access} onChange={setAccess} databases={databases} locked={role === 'admin'} />}
      {email && problem && <div className="hint">{problem}</div>}
      <div className="note">
        {teams === false && 'The employee directory is not connected, so type the person\'s work email. '}
        {picked ? `${picked.email}. ` : ''}{ROLE_HELP[role]}
      </div>
      {note && <div className="hint ok">{note}</div>}
      {error && <div className="error-text small">{error}</div>}
    </form>
  )
}
