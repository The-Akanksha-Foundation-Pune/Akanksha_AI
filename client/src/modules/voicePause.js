// When a voice recording has ended by itself (user request, 7 Dec 2026): the person spoke, then stayed quiet for
// stopAfterMs. voice.jsx feeds it one loudness reading (RMS of the samples, 0 to 1) about every 100 ms. Kept out
// of the component so a test can replay recorded readings through exactly this code.
//
// Talking = smoothed loudness at least SPEECH_MIN and SPEECH_FACTOR times the room's quietest moment, and at
// least PAUSE_FRACTION of the person's recent loudest (a peak that holds through a pause and fades only while
// they talk, so a cough wears off). Anything less is a pause. MIN_SPEECH_MS of talking arms the stop, counting
// only readings whose own (unsmoothed) loudness is speech too: smoothing stretched a 200 ms cough past 400 ms.
//
// The room's quietest moment is only known once there has been a quiet moment. Someone who starts talking the
// moment they click sets it with their own voice, and the first version of this then counted almost nothing as
// speech and never stopped (found 7 Dec 2026, about one try in two in the test). So every reading is judged
// again, each time, against the quietest moment known now. Earlier versions also failed against Chrome raising
// the microphone's gain after recording starts; see the voice module's entry in CLAUDE.md.
const SPEECH_MIN = 0.012
const SPEECH_FACTOR = 3
const PAUSE_FRACTION = 0.3
const PEAK_FADE = 0.99 // per reading while talking; it holds still through a pause, or the pause would end itself
const MIN_SPEECH_MS = 400 // a cough or a click is not enough to arm it
const SETTLE_MS = 300 // the first readings can be zero while the microphone starts; they do not count as the room

export function pauseDetector({ stopAfterMs, startedAt }) {
  let smooth = 0
  let floor = Infinity
  let voice = 0
  let lastAt = startedAt
  const readings = [] // { at, ms, rms, level, pause }: level = smoothed; pause = what counted as a pause then
  return function hear(rms, now) {
    smooth = smooth * 0.6 + rms * 0.4
    if (now - startedAt > SETTLE_MS) floor = Math.min(floor, smooth)
    voice = Math.max(smooth, smooth >= voice * PAUSE_FRACTION ? voice * PEAK_FADE : voice)
    readings.push({ at: now, ms: now - lastAt, rms, level: smooth, pause: voice * PAUSE_FRACTION })
    lastAt = now
    if (!(stopAfterMs > 0)) return false
    const speech = Math.max(SPEECH_MIN, (Number.isFinite(floor) ? floor : 0) * SPEECH_FACTOR)
    let spokenMs = 0
    let lastSpeech = -Infinity
    // Talking = smoothed level above both marks. Only talking counts towards arming, so the stop can never be
    // armed before anything has counted as the last word (counting raw readings on their own once stopped a
    // recording 1.2 s into the question).
    for (const r of readings) {
      if (r.level < speech || r.level < r.pause) continue
      lastSpeech = r.at
      if (r.rms >= speech) spokenMs += r.ms
    }
    return spokenMs >= MIN_SPEECH_MS && now - lastSpeech >= stopAfterMs
  }
}
