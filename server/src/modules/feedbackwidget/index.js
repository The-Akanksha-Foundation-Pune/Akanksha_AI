// Feedback widget module: hands the cross-app feedback widget a short-lived token
// saying who is signed in. Nothing else. No prompt, no tools, no tables.
//
// The widget itself lives in the feedback-service repo and is loaded by one <script>
// tag in client/index.html. It is served from another path on the same host, so it
// cannot read Prism's session cookie; this endpoint is how it learns the person's
// work email without Prism trusting anything the browser says.
//
// Named `feedbackwidget`, not `feedback`, on purpose: the AI database already has a
// `feedback` table for thumbs up/down on answers (modules/learned). The two are
// unrelated and must not be confused.
//
// This module writes nothing, reads no database, and calls no model.
import { Router } from 'express';
import { createHmac } from 'node:crypto';

// Prism's key in the feedback service; the same value is data-app in client/index.html.
const APP_KEY = '0729cdabc3cadbe44dd49852d4f267955e954009b2f2ef00b7';
const TOKEN_MINUTES = 10;

const b64url = (input) =>
  Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// A plain HS256 JWT. Done with node:crypto rather than by adding jsonwebtoken to this
// app's dependencies: it is ten lines, and the feedback service verifies any correctly
// signed token however it was made.
function signHs256(payload, secret) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${header}.${body}.${signature}`;
}

const router = Router();

// GET /api/modules/feedbackwidget/token
// requireUser already ran for every /api route except health and auth, so req.user is set.
router.get('/token', (req, res) => {
  const secret = process.env.FEEDBACK_APP_SECRET;
  // No secret configured means the feedback module is not set up for this deployment.
  // Answer 404 rather than an error: the widget then quietly does nothing, which is
  // what should happen on a server that was never meant to collect feedback.
  if (!secret) return res.status(404).json({ error: 'Feedback is not configured' });

  const email = String(req.user?.email || '').trim().toLowerCase();
  if (!email) return res.status(404).json({ error: 'No email on this account' });

  const now = Math.floor(Date.now() / 1000);
  const token = signHs256(
    { email, app_key: APP_KEY, iat: now, exp: now + TOKEN_MINUTES * 60 },
    secret,
  );
  // Never cached: it is a credential, and it expires.
  res.set('Cache-Control', 'no-store');
  res.json({ token });
});

export default { name: 'feedbackwidget', order: 90, routes: router };
