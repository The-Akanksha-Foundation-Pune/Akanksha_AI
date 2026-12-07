// Voice module: ask by voice (user request, 7 Dec 2026; admins only to start, at the user's word).
//
// The browser records a question and posts the audio here; ElevenLabs Speech-to-Text (Scribe v2) turns it into
// text, which goes back into the chat box for the person to read and send themselves. Nothing here talks to
// Claude, nothing is stored, and the person's Prism credit is not charged: ElevenLabs bills its own credits.
//
// The audio leaves Akanksha: it is sent to ElevenLabs. The microphone button says so, and so does the setting.
//
// Needs ELEVENLABS_API_KEY in the root .env. Without it, or with module.voice.enabled = 0, /me says the feature is
// unavailable and the client does not show the microphone. Who may use it is the setting voice.roles.
import express, { Router } from 'express';
import { getSetting } from '../../appDb.js';

const STT_URL = 'https://api.elevenlabs.io/v1/speech-to-text';
const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 30000;

// Values of the voice.roles and voice.language settings (admin module EDITABLE), keep the two in step.
const ROLES = { admin: ['admin'], 'admin, analyst': ['admin', 'analyst'], everyone: ['admin', 'analyst', 'viewer'] };
const LANGUAGES = { English: 'eng', Hindi: 'hin', Marathi: 'mar', Detect: null };

// Words Scribe should listen for. Without them a test clip came back with "RAS" for RAZ and "MOE" for MOY
// (7 Dec 2026). Scribe takes up to 100, each at most 5 words; add Akanksha's own terms here, not common words.
const KEYTERMS = ['RAZ', 'MOY', 'BOY', 'EOY', 'Akanksha', 'Prism', 'Junior KG', 'Senior KG', 'Edustems', 'Tether', 'IT visit', 'Kaleidoscope'];

async function available(user) {
  if (!process.env.ELEVENLABS_API_KEY) return false;
  const flag = await getSetting('module.voice.enabled', '1');
  if (flag === '0' || flag === 'false') return false;
  const roles = ROLES[await getSetting('voice.roles', 'admin')] || ROLES.admin;
  return roles.includes(user?.role);
}

async function maxSeconds() {
  const n = Math.floor(Number(await getSetting('voice.max_seconds', 60)));
  return Number.isFinite(n) ? Math.min(300, Math.max(10, n)) : 60;
}

// Seconds of quiet after speech that end a recording in the browser (voice.jsx); 0 = only the stop button.
async function stopAfterSilence() {
  const n = Number(await getSetting('voice.stop_after_silence', 2));
  return Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : 2;
}

const extensionOf = (type) => (/mp4|m4a|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : 'webm');

// ElevenLabs' refusal, in words a person can act on. The details go to the server log, never the key.
function refusal(status, body) {
  const code = String(body?.detail?.status || body?.detail?.code || '');
  if (/quota|credit/i.test(code) || status === 402) return 'The ElevenLabs credits for this month are used up. Type your question instead.';
  if (status === 401 || status === 403) return 'ElevenLabs refused the app\'s key. Ask whoever runs Prism to check ELEVENLABS_API_KEY.';
  if (status === 429) return 'ElevenLabs is busy. Wait a few seconds and try again.';
  return 'Could not turn the recording into text. Try again, or type your question.';
}

const router = Router();

router.get('/me', async (req, res) => {
  try {
    const ok = await available(req.user);
    res.json(ok ? { available: true, maxSeconds: await maxSeconds(), stopAfterSilence: await stopAfterSilence() } : { available: false });
  } catch (err) {
    console.error('[voice] me', err.message);
    res.json({ available: false });
  }
});

// Body: the recording itself (audio/webm from Chrome and Firefox, audio/mp4 from Safari). Answer: { text }.
router.post('/transcribe', express.raw({ type: () => true, limit: MAX_BYTES }), async (req, res) => {
  try {
    if (!(await available(req.user))) return res.status(403).json({ error: 'Asking by voice is not switched on for you' });
    if (!Buffer.isBuffer(req.body) || req.body.length < 1000) return res.status(400).json({ error: 'That recording was too short. Try again.' });

    const type = String(req.headers['content-type'] || 'audio/webm').split(';')[0].trim();
    const form = new FormData();
    form.append('file', new Blob([req.body], { type }), `question.${extensionOf(type)}`);
    form.append('model_id', 'scribe_v2');
    form.append('tag_audio_events', 'false');
    form.append('no_verbatim', 'true');
    form.append('timestamps_granularity', 'none');
    for (const term of KEYTERMS) form.append('keyterms', term);
    const language = LANGUAGES[await getSetting('voice.language', 'English')];
    if (language) form.append('language_code', language);

    const started = Date.now();
    const r = await fetch(STT_URL, {
      method: 'POST',
      headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.warn(`[voice] ElevenLabs ${r.status} for user ${req.user.id}:`, JSON.stringify(body?.detail || body).slice(0, 300));
      return res.status(502).json({ error: refusal(r.status, body) });
    }
    const text = String(body.text || '').replace(/\s+/g, ' ').trim();
    console.log(`[voice] user ${req.user.id}: ${req.body.length} bytes ${type}, ${text.length} chars, ${Date.now() - started} ms` +
      (text ? '' : `, no words (detected ${body.language_code || '?'} at ${Number(body.language_probability || 0).toFixed(2)})`));
    res.json({ text });
  } catch (err) {
    const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
    console.error('[voice] transcribe', err.message);
    res.status(502).json({ error: timedOut ? 'ElevenLabs took too long. Try a shorter question, or type it.' : 'Could not turn the recording into text. Try again, or type your question.' });
  }
});

// A recording over MAX_BYTES is refused by express.raw before the handler; answer it in the same shape.
router.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That recording is too long. Try a shorter question.' });
  next(err);
});

export default {
  name: 'voice',
  order: 95,
  routes: router,
};
