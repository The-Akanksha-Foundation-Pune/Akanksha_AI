// Ask by voice (user request, 7 Dec 2026): a microphone beside Send. Click to record, click again to stop; the
// recording goes to the voice module, which has ElevenLabs write it down, and the text is asked as the question
// at once (user request the same day; voice.auto_send = 0 leaves it in the chat box to check instead). The
// choice is passed to onText, and App.jsx sends. Esc while recording throws the recording away. Shown only when
// /api/modules/voice/me says so (key set on the server, role allowed in Admin > Settings > Voice).
//
// A level meter shows whether the microphone is hearing anything. A recording that stayed silent (a muted or
// wrong microphone, which on 7 Dec 2026 came back from ElevenLabs as "no words") is not sent: the person is
// told which microphone the browser used and where to pick another.
//
// Auto-stop (user request, 7 Dec 2026): once the person has spoken, a pause of voice.stop_after_silence
// seconds (default 2, 0 = off) ends the recording and sends it, as if they had clicked stop. The decision is in
// voicePause.js, apart from the component so recorded readings can be replayed through it.
//
// When a recording fails on the way (Prism's server restarting, ElevenLabs refusing or not answering) the
// message says which, with ElevenLabs' own reason, and "Send again" re-sends the same recording.
import { useEffect, useRef, useState } from 'react'
import { pauseDetector } from './voicePause.js'

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
const PRIVACY = 'Your recording is sent to ElevenLabs, a company outside Akanksha, to turn it into text.'

// Loudness is the RMS of the samples, 0 to 1. A muted or wrong microphone gives 0; room noise with noise
// suppression on stays under SILENT; speech near a laptop microphone is roughly 0.02 to 0.2.
const SILENT = 0.003
const QUIET = 0.012
const METER = [0.08, 0.2, 0.4, 0.65]
const CHOOSE = 'Pick another in the browser\'s site settings (icon left of the address bar) or your computer\'s sound settings.'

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
  const [level, setLevel] = useState(0)
  const [heard, setHeard] = useState(false)
  const [retry, setRetry] = useState(null) // { blob, entry } of a recording that failed on the way
  const rec = useRef(null)
  // The recording ends in a callback made when it started, so the newest onText (and the app state it reads,
  // such as words already typed in the box) is kept here.
  const onTextRef = useRef(onText)
  useEffect(() => { onTextRef.current = onText })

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
    r.audio?.close().catch(() => {})
  }, [])

  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => { setError(''); setRetry(null) }, retry ? 60000 : 8000)
    return () => clearTimeout(t)
  }, [error, retry])

  const finish = (cancel) => {
    const r = rec.current
    if (!r) return
    rec.current = null
    r.cancelled = cancel
    clearInterval(r.timer)
    if (r.recorder.state !== 'inactive') r.recorder.stop()
    r.stream.getTracks().forEach((t) => t.stop())
    r.audio?.close().catch(() => {})
    setLevel(0)
    setState(cancel ? 'idle' : 'working')
  }

  useEffect(() => {
    if (state !== 'recording') return
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish(true) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state])

  if (!info?.available || typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null

  const upload = async (blob, entry) => {
    setError('')
    setRetry(null)
    setState('working')
    let message = ''
    let again = false
    try {
      const r = await fetch('/api/modules/voice/transcribe', { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob })
      const j = await r.json().catch(() => null)
      if (!r.ok) {
        // No JSON at all means the answer did not come from the voice module: Prism's server is down or restarting.
        again = !j?.error || r.status >= 500 || r.status === 429
        message = j?.error
          ? (j.reason ? `${j.error} (${j.reason})` : j.error)
          : `Prism's server did not answer (HTTP ${r.status}). It may be restarting.`
      } else if (!j?.text) {
        message = entry.peak !== null && entry.peak < QUIET
          ? `Your microphone is very quiet ("${entry.device}"). Speak closer to it or turn up its input level, then try again.`
          : 'ElevenLabs heard sound but no words in it. Try again, speaking clearly.'
      } else {
        onTextRef.current(j.text, info.autoSend !== false)
      }
    } catch {
      again = true
      message = 'Prism\'s server could not be reached. Check the connection.'
    }
    if (message) { setError(message); if (again) setRetry({ blob, entry }) }
    setState('idle')
  }

  const start = async () => {
    setError('')
    setRetry(null)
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
    const device = stream.getAudioTracks()[0]?.label || 'the default microphone'
    // The meter: an analyser on the same stream. If the browser refuses one, recording still works, unchecked.
    let audio = null
    let analyser = null
    try {
      audio = new AudioContext()
      analyser = audio.createAnalyser()
      analyser.fftSize = 2048
      audio.createMediaStreamSource(stream).connect(analyser)
    } catch {
      audio?.close().catch(() => {})
      audio = null
      analyser = null
    }
    const samples = analyser ? new Float32Array(analyser.fftSize) : null
    const stopAfter = analyser ? Number(info.stopAfterSilence ?? 2) || 0 : 0
    const entry = { recorder, stream, audio, timer: null, cancelled: false, peak: analyser ? 0 : null, device }
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    recorder.onstop = () => {
      if (entry.cancelled) return
      if (entry.peak !== null && entry.peak < SILENT) {
        setState('idle')
        setError(`No sound came from your microphone ("${device}"), so nothing was sent. ${CHOOSE}`)
        return
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
      if (blob.size < 1000) { setState('idle'); setError('That was too short. Say your question, then click stop.'); return }
      upload(blob, entry)
    }
    const startedAt = Date.now()
    const paused = pauseDetector({ stopAfterMs: stopAfter * 1000, startedAt })
    entry.timer = setInterval(() => {
      const now = Date.now()
      const s = Math.floor((now - startedAt) / 1000)
      setSecs(s)
      if (analyser) {
        analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (const x of samples) sum += x * x
        const rms = Math.sqrt(sum / samples.length)
        entry.peak = Math.max(entry.peak, rms)
        setLevel(rms)
        if (rms >= SILENT) setHeard(true)
        if (paused(rms, now)) { finish(false); return }
      }
      if (s >= info.maxSeconds) finish(false)
    }, 100)
    rec.current = entry
    setSecs(0)
    setLevel(0)
    setHeard(!analyser)
    setState('recording')
    recorder.start()
  }

  const recording = state === 'recording'
  const working = state === 'working'
  const title = recording ? 'Stop and write it down (Esc throws it away)' : `Ask by voice. ${PRIVACY}`

  return (
    <div className="voice">
      {recording && (
        <span className="voice-status live" aria-live="polite">
          <span className="voice-meter" aria-hidden="true">{METER.map((t) => <i key={t} className={level >= t * 0.1 ? 'on' : ''} />)}</span>
          <span className="voice-time">Listening {clock(secs)}</span>
          {!heard && secs >= 2
            ? <span className="voice-warn">· no sound yet</span>
            : <span className="voice-hint"> · {Number(info.stopAfterSilence ?? 2) > 0 ? 'pause to finish' : 'Esc to cancel'}</span>}
        </span>
      )}
      {working && <span className="voice-status" aria-live="polite">Writing it down…</span>}
      {!recording && !working && error && (
        <span className="voice-status error" role="alert">
          <span>{error}</span>
          {retry && <button type="button" className="link-btn voice-retry" onClick={() => upload(retry.blob, retry.entry)}>Send again</button>}
        </span>
      )}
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
