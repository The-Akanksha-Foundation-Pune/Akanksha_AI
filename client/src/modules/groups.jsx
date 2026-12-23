// Groups of colleagues (user request, 9 Dec 2026): made here, then chosen in the "Share with" picker so an
// answer or a whole chat goes to that group only. Shown in Settings > Groups (userSettings.jsx), which passes
// `plain` because that page has its own heading. Server: modules/groups.
import { useEffect, useState } from 'react'
import { Avatar } from './auth.jsx'

async function call(path, method = 'GET', body) {
  const r = await fetch('/api/modules/groups' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || `Something went wrong (${r.status})`)
  return d
}

function GroupCard({ group, me, people, onChanged, onError }) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(group.name)
  const [adding, setAdding] = useState('')
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = async (fn) => { setBusy(true); onError(''); try { await fn(); await onChanged() } catch (err) { onError(err.message) } finally { setBusy(false) } }
  const inGroup = new Set(group.members.map((m) => m.id))
  const canAdd = people.filter((p) => p.canMessage && !inGroup.has(p.id))
  const count = group.members.length
  return (
    <article className="group-card">
      <header className="group-head">
        {renaming ? (
          <form className="group-rename" onSubmit={(e) => { e.preventDefault(); run(async () => { await call(`/${group.id}/name`, 'POST', { name }); setRenaming(false) }) }}>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label="Group name" autoFocus />
            <button type="submit" className="action-btn primary" disabled={busy || !name.trim()}>Save</button>
            <button type="button" className="action-btn" onClick={() => { setRenaming(false); setName(group.name) }}>Cancel</button>
          </form>
        ) : (
          <>
            <h2>{group.name}</h2>
            <span className="group-sub">{count} {count === 1 ? 'person' : 'people'} · made by {group.mine ? 'you' : group.by}{group.member ? '' : ' · you are not in this group'}</span>
          </>
        )}
      </header>
      <ul className="group-members">
        {group.members.map((m) => (
          <li key={m.id}>
            <Avatar user={{ name: m.name, picture: m.picture }} />
            <span className="group-member-name">{m.name}{m.id === me ? ' (you)' : ''}{m.active ? '' : ' (no longer has access)'}</span>
            {/* the person who made the group stays in it */}
            {group.canManage && m.id !== group.ownerId && (
              <button type="button" className="group-x" disabled={busy} onClick={() => run(() => call(`/${group.id}/members/${m.id}`, 'DELETE'))} title={`Remove ${m.name} from this group`} aria-label={`Remove ${m.name} from this group`}>×</button>
            )}
          </li>
        ))}
      </ul>
      <div className="group-foot">
        {group.canManage && (
          <form className="group-add" onSubmit={(e) => { e.preventDefault(); if (adding) run(async () => { await call(`/${group.id}/members`, 'POST', { userId: Number(adding) }); setAdding('') }) }}>
            <select value={adding} onChange={(e) => setAdding(e.target.value)} aria-label="Add a person to this group">
              <option value="">Add a person…</option>
              {canAdd.map((p) => <option key={p.id} value={p.id}>{p.name}{p.team ? ` · ${p.team}` : ''}</option>)}
            </select>
            <button type="submit" className="action-btn" disabled={busy || !adding}>Add</button>
          </form>
        )}
        {group.canManage && !renaming && <button type="button" className="action-btn" onClick={() => setRenaming(true)}>Rename</button>}
        {group.member && !group.mine && <button type="button" className="action-btn" disabled={busy} onClick={() => run(() => call(`/${group.id}/members/${me}`, 'DELETE'))}>Leave</button>}
        {group.canManage && (sure
          ? <button type="button" className="action-btn danger" disabled={busy} onClick={() => run(() => call(`/${group.id}`, 'DELETE'))}>Really remove it?</button>
          : <button type="button" className="action-btn" onClick={() => setSure(true)}>Remove group</button>)}
      </div>
    </article>
  )
}

export default function GroupsManager({ me, onBack, onChanged, plain }) {
  const [groups, setGroups] = useState(null)
  const [people, setPeople] = useState([])
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const load = async () => {
    try { const d = await call(''); setGroups(d.groups || []) } catch (err) { setError(err.message); setGroups([]) }
    onChanged?.()
  }
  useEffect(() => {
    load()
    fetch('/api/modules/people/list').then((r) => (r.ok ? r.json() : null)).then((d) => d?.people && setPeople(d.people)).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const create = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true); setError('')
    try { await call('', 'POST', { name }); setName(''); await load() } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <>
      {!plain && (
        <div className="guide-head">
          <div>
            <h1>Groups</h1>
            <p className="guide-lead">A group is a set of colleagues you choose. When you share an answer or a chat, you can send it to one group instead of everyone. A group never lets anyone see data they do not already have access to.</p>
          </div>
          {onBack && <button type="button" className="action-btn" onClick={onBack}>Back</button>}
        </div>
      )}
      <form className="group-new guide-card wide" onSubmit={create}>
        <label htmlFor="group-new-name">New group</label>
        <input id="group-new-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="For example: Pune school leaders" />
        <button type="submit" className="action-btn primary" disabled={busy || !name.trim()}>Make group</button>
      </form>
      {error && <div className="error-text">{error}</div>}
      {groups && groups.length === 0 && !error && <div className="guide-card wide"><p className="guide-about">You are in no group yet. Name one above, then add the people.</p></div>}
      <div className="board-grid">
        {(groups || []).map((g) => <GroupCard key={g.id} group={g} me={me} people={people} onChanged={load} onError={setError} />)}
      </div>
    </>
  )
}
