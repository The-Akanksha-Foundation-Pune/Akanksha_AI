import { useCallback, useEffect, useRef, useState } from 'react'

// The launch film (client/public/prism-film.mp4). Three ways it is shown:
//   'first'  – the person has never watched it to the end: it covers the whole window, nothing else is on
//              the page and there is no close button. It is recorded as watched when it reaches the end.
//   'again'  – every later visit, once per browser tab: a window over the app with a close button and a
//              "Don't show me next time" tick box.
//   'manual' – opened from the "What can I ask?" page: the same window, without the tick box.
// A browser will not start a video with sound until the person has clicked on the page, so 'first' always
// opens on the poster with a Play button; the others try to start and fall back to the same button.

const BASE = import.meta.env.BASE_URL
const FILM = `${BASE}prism-film.mp4`
const POSTER = `${BASE}prism-film.jpg`
const STALL_MS = 10000 // 'first' only: let the person in if the film has not started this long after Play

const tell = (event) => fetch('/api/modules/auth/intro', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event }),
}).catch(() => {})

const shownKey = (userId) => `akanksha_ai_intro_shown_${userId}`
export function shownThisVisit(userId) { try { return sessionStorage.getItem(shownKey(userId)) === '1' } catch { return false } }
export function markShownThisVisit(userId) { try { sessionStorage.setItem(shownKey(userId), '1') } catch { /* ignore */ } }

const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

export default function IntroFilm({ mode, onDone }) {
  const first = mode === 'first'
  const video = useRef(null)
  const [started, setStarted] = useState(false)
  const [waiting, setWaiting] = useState(false) // Play was clicked, no picture yet
  const [hide, setHide] = useState(false)
  const canSkip = first && reducedMotion() // the film flashes and shakes; do not hold these people to it

  const play = useCallback(() => {
    const v = video.current
    if (!v) return
    setWaiting(true)
    v.play().catch(() => setWaiting(false))
  }, [])

  // The windowed versions try to start by themselves; when the browser refuses, the Play button stays.
  useEffect(() => { if (!first) video.current?.play().catch(() => {}) }, [first])

  // No close button the first time, so a film that cannot play must not lock the person out. They are let
  // in without it being recorded as watched, so it is offered again on their next visit.
  useEffect(() => {
    if (!first || !waiting || started) return undefined
    const timer = setTimeout(() => onDone(), STALL_MS)
    return () => clearTimeout(timer)
  }, [first, waiting, started, onDone])

  const close = useCallback(() => {
    if (mode === 'again' && hide) tell('hide')
    onDone()
  }, [mode, hide, onDone])

  useEffect(() => {
    if (first) return undefined
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [first, close])

  const ended = () => {
    if (first) { tell('watched'); onDone(true) }
  }
  const failed = () => { if (first) onDone(); else setWaiting(false) }

  const player = (
    <div className="intro-stage">
      <video
        ref={video}
        className="intro-video"
        src={FILM}
        poster={POSTER}
        preload="auto"
        playsInline
        controls={!first && started}
        disablePictureInPicture
        controlsList="nodownload noplaybackrate"
        onPlaying={() => { setStarted(true); setWaiting(false) }}
        onEnded={ended}
        onError={failed}
        onContextMenu={(e) => e.preventDefault()}
      />
      {!started && (
        <button type="button" className="intro-play" onClick={play} disabled={waiting} autoFocus>
          <span className="intro-play-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg></span>
          <span>{waiting ? 'Starting…' : first ? 'Play the Prism film' : 'Play'}</span>
          {first && !waiting && <small>52 seconds, with sound</small>}
        </button>
      )}
    </div>
  )

  if (first) {
    return (
      <div className="intro-full" role="dialog" aria-modal="true" aria-label="The Prism launch film">
        {player}
        {canSkip && <button type="button" className="intro-skip" onClick={() => { tell('watched'); onDone(true) }}>Skip the film</button>}
      </div>
    )
  }

  return (
    <div className="intro-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="intro-window" role="dialog" aria-modal="true" aria-label="The Prism launch film">
        <div className="intro-bar">
          <strong>The Prism film</strong>
          <button type="button" className="icon-btn" onClick={close} title="Close" aria-label="Close">✕</button>
        </div>
        {player}
        <div className="intro-foot">
          {mode === 'again'
            ? <label className="intro-check"><input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} /> Don't show me next time</label>
            : <span />}
          <button type="button" className="action-btn primary" onClick={close}>Close</button>
        </div>
      </div>
    </div>
  )
}
