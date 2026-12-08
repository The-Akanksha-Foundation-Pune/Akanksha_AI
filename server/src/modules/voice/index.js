// Voice module: ask by voice (user request, 7 Dec 2026; admins only to start, at the user's word).
//
// The browser records a question and posts the audio here; ElevenLabs Speech-to-Text (Scribe v2) turns it into
// text, which the browser sends as the question at once (voice.auto_send, default on, user request 7 Dec 2026)
// or leaves in the chat box to check. This module never talks to Claude and stores nothing; ElevenLabs bills its
// own credits, not the person's Prism credit (the question it sends is charged like a typed one).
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

// ElevenLabs' own words for a refusal, short, for the person to pass on: "ElevenLabs 422: <message>".
function reasonOf(status, body) {
  const d = body?.detail;
  const text = Array.isArray(d) ? d.map((x) => x?.msg).filter(Boolean).join('; ') : String(d?.message || (typeof d === 'string' ? d : '') || body?.message || '');
  const said = text.replace(/\s+/g, ' ').trim().slice(0, 160);
  return `ElevenLabs ${status}${said ? `: ${said}` : ''}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One call to Scribe. A connection that fails, a 5xx or a 429 is tried once more after a short wait, so a passing
// fault does not reach the person; a timeout is not, since the second try would likely take as long.
async function scribe(buildForm) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(STT_URL, {
        method: 'POST',
        headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
        body: buildForm(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (attempt === 1 && (r.status >= 500 || r.status === 429)) {
        console.warn(`[voice] ElevenLabs ${r.status}, trying once more`);
        await r.arrayBuffer().catch(() => {});
        await sleep(800);
        continue;
      }
      return r;
    } catch (err) {
      const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
      if (attempt > 1 || timedOut) throw err;
      console.warn('[voice] could not reach ElevenLabs, trying once more:', err.cause?.code || err.message);
      await sleep(800);
    }
  }
}

const router = Router();

router.get('/me', async (req, res) => {
  try {
    const ok = await available(req.user);
    res.json(ok
      ? { available: true, maxSeconds: await maxSeconds(), stopAfterSilence: await stopAfterSilence(), autoSend: (await getSetting('voice.auto_send', '1')) !== '0' }
      : { available: false });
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
    const language = LANGUAGES[await getSetting('voice.language', 'English')];
    const audio = new Blob([req.body], { type });
    // A new form for each try: a body is read once.
    const buildForm = () => {
      const form = new FormData();
      form.append('file', audio, `question.${extensionOf(type)}`);
      form.append('model_id', 'scribe_v2');
      form.append('tag_audio_events', 'false');
      form.append('no_verbatim', 'true');
      form.append('timestamps_granularity', 'none');
      for (const term of KEYTERMS) form.append('keyterms', term);
      if (language) form.append('language_code', language);
      return form;
    };

    const started = Date.now();
    const r = await scribe(buildForm);
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.warn(`[voice] ElevenLabs ${r.status} for user ${req.user.id}, ${req.body.length} bytes ${type}:`, JSON.stringify(body?.detail || body).slice(0, 300));
      return res.status(502).json({ error: refusal(r.status, body), reason: reasonOf(r.status, body) });
    }
    const text = String(body.text || '').replace(/\s+/g, ' ').trim();
    console.log(`[voice] user ${req.user.id}: ${req.body.length} bytes ${type}, ${text.length} chars, ${Date.now() - started} ms` +
      (text ? '' : `, no words (detected ${body.language_code || '?'} at ${Number(body.language_probability || 0).toFixed(2)})`));
    res.json({ text });
  } catch (err) {
    const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
    console.error('[voice] transcribe', err.message, err.cause?.code || '');
    res.status(502).json(timedOut
      ? { error: 'ElevenLabs took too long. Try a shorter question, or type it.', reason: `no answer from ElevenLabs in ${TIMEOUT_MS / 1000} s` }
      : { error: 'Could not reach ElevenLabs. Send it again, or type your question.', reason: String(err.cause?.code || err.message).slice(0, 160) });
  }
});

// express.raw refuses a recording over MAX_BYTES, or one whose upload broke off, before the handler runs; answer
// those in the same shape, so the browser shows a sentence and not the default error page.
router.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That recording is too long. Try a shorter question.' });
  if (err?.type === 'request.aborted' || err?.type === 'request.size.invalid') return res.status(400).json({ error: 'The recording did not arrive whole. Send it again.', reason: err.type });
  next(err);
});

export default {
  name: 'voice',
  order: 95,
  routes: router,
};
