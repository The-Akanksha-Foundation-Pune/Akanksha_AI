// "Share with" picker (user request, 9 Dec 2026): Everyone, or one of the person's groups. Used by the pin
// button under an answer and by the Share button in the chat header (boards.jsx). It only chooses; the caller
// does the sharing. Groups are made and changed in Settings > Groups (groups.jsx).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export default function SharePicker({ title, currentName, onPick, onStop, stopLabel, onClose, up }) {
  const [groups, setGroups] = useState(null)
  const [off, setOff] = useState(false) // groups are not set up on this server (migration 016)
  const ref = useRef(null)
  // The list opens to the right of its button when it goes up and to the left when it goes down. If that
  // side would leave the chat column (a narrow window, or a header that has wrapped), it opens the other way.
  const [flip, setFlip] = useState(false)
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    const main = ref.current?.closest('.main')?.getBoundingClientRect()
    const min = (main?.left ?? 0) + 8
    const max = (main?.right ?? window.innerWidth) - 8
    if (r && !flip && (r.left < min || r.right > max)) setFlip(true)
  }, [groups, flip])
  useEffect(() => {
    let live = true
    fetch('/api/modules/groups').then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!live) return
      if (!r.ok) { setOff(true); setGroups([]) } else setGroups((d.groups || []).filter((g) => g.member))
    }).catch(() => live && setGroups([]))
    return () => { live = false }
  }, [])
  useEffect(() => {
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    const esc = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [onClose])
  return (
    <div ref={ref} className={`share-pop ${up ? 'up' : 'down'} ${flip ? 'flip' : ''}`} role="menu" aria-label={title}>
      <div className="share-pop-title">{title}</div>
      <button type="button" role="menuitem" className={`share-opt ${currentName === 'Everyone' ? 'on' : ''}`} onClick={() => onPick({ audience: 'all' })}>
        <span>Everyone<em>Anyone on Prism who may see this data</em></span>
      </button>
      {groups === null && <div className="share-pop-note plain">Loading your groups…</div>}
      {(groups || []).map((g) => (
        <button key={g.id} type="button" role="menuitem" className={`share-opt ${currentName === g.name ? 'on' : ''}`} onClick={() => onPick({ audience: 'group', groupId: g.id })}>
          <span>{g.name}<em>{g.members.length} {g.members.length === 1 ? 'person' : 'people'}, this group only</em></span>
        </button>
      ))}
      {onStop && <button type="button" role="menuitem" className="share-opt danger" onClick={onStop}><span>{stopLabel}</span></button>}
      {!off && groups && <div className="share-pop-note">{groups.length ? 'Make or change groups in Settings (the gear), under Groups.' : 'You are in no group yet. Make one in Settings (the gear), under Groups.'}</div>}
    </div>
  )
}
