// Ask by voice (user request, 7 Dec 2026): a microphone beside Send. Click to record, click again to stop; the
// recording goes to the voice module, which has ElevenLabs write it down, and the text lands in the chat box
// for the person to check and send. Esc while recording throws the recording away. Shown only when
// /api/modules/voice/me says so (key set on the server, role allowed in Admin > Settings > Voice).
import { useEffect, useRef, useState } from 'react'

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
const PRIVACY = 'Your recording is sent to ElevenLabs, a company outside Akanksha, to turn it into text.'

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  )
}

export default function VoiceButton({ disabled, onText }) {
  const [info, setInfo] = useState(null)
  const [state, setState] = useState('idle') // idle | recording | working
  const [secs, setSecs] = useState(0)
  const [error, setError] = useState('')
  const rec = useRef(null)

  useEffect(() => {
    let live = true
    fetch('/api/modules/voice/me').then((r) => (r.ok ? r.json() : null)).then((j) => { if (live) setInfo(j) }).catch(() => {})
    return () => { live = false }
  }, [])

  // Let go of the microphone if the page goes away mid-recording.
  useEffect(() => () => {
    const r = rec.current
    if (!r) return
    r.cancelled = true
    clearInterval(r.timer)
    r.stream.getTracks().forEach((t) => t.stop())
  }, [])

  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => setError(''), 8000)
    return () => clearTimeout(t)
  }, [error])

  const finish = (cancel) => {
    const r = rec.current
    if (!r) return
    rec.current = null
    r.cancelled = cancel
    clearInterval(r.timer)
    if (r.recorder.state !== 'inactive') r.recorder.stop()
    r.stream.getTracks().forEach((t) => t.stop())
    setState(cancel ? 'idle' : 'working')
  }

  useEffect(() => {
    if (state !== 'recording') return
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish(true) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state])

  if (!info?.available || typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null

  const upload = async (blob) => {
    try {
      const r = await fetch('/api/modules/voice/transcribe', { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Could not turn the recording into text. Try again, or type your question.')
      if (!j.text) throw new Error('No words came through. Try again a little closer to the microphone.')
      onText(j.text)
    } catch (err) {
      setError(err.message)
    } finally {
      setState('idle')
    }
  }

  const start = async () => {
    setError('')
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch {
      setError('Prism could not use the microphone. Allow it for this site in the browser and try again.')
      return
    }
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    const chunks = []
    const entry = { recorder, stream, timer: null, cancelled: false }
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    recorder.onstop = () => {
      if (entry.cancelled) return
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
      if (blob.size < 1000) { setState('idle'); setError('That was too short. Say your question, then click stop.'); return }
      upload(blob)
    }
    const startedAt = Date.now()
    entry.timer = setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000)
      setSecs(s)
      if (s >= info.maxSeconds) finish(false)
    }, 250)
    rec.current = entry
    setSecs(0)
    setState('recording')
    recorder.start()
  }

  const recording = state === 'recording'
  const working = state === 'working'
  const title = recording ? 'Stop and write it down (Esc throws it away)' : `Ask by voice. 
// ${PRIVACY}
`

  return (
    <div className="voice">
      {recording && <span className="voice-status live" aria-live="polite"><span className="voice-dot" />Listening {clock(secs)}<span className="voice-hint"> · Esc to cancel</span></span>}
      {working && <span className="voice-status" aria-live="polite">Writing it down…</span>}
      {!recording && !working && error && <span className="voice-status error" role="alert">{error}</span>}
      <button
        type="button"
        className={`mic${recording ? ' on' : ''}`}
        onClick={() => (recording ? finish(false) : start())}
        disabled={working || (!recording && disabled)}
        title={title}
        aria-label={recording ? 'Stop recording' : 'Ask by voice'}
        aria-pressed={recording}
      >
        {recording ? <span className="mic-stop" aria-hidden="true" /> : <MicIcon />}
      </button>
    </div>
  )
}
