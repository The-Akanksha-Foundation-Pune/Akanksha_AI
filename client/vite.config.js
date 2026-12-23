import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Where the browser loads the feedback widget from: FEEDBACK_WIDGET_URL in the root .env
// (e.g. http://localhost:4200/v1/widget.js). Unset, the same-host path nginx serves in
// production. Only an http(s) address or a path starting with "/" is accepted, so the
// value cannot break out of the src attribute.
function feedbackWidgetUrl(env) {
  const fallback = '/feedback-api/v1/widget.js'
  const value = String(env.FEEDBACK_WIDGET_URL || '').trim()
  if (!value) return fallback
  if (/^(https?:\/\/|\/)[^\s"'<>]*$/.test(value)) return value
  console.warn(`FEEDBACK_WIDGET_URL is not an http(s) address or a path; using ${fallback}`)
  return fallback
}

export default defineConfig(({ mode }) => {
  // Local API port comes from the root .env. macOS AirPlay often holds 5000.
  const env = loadEnv(mode, rootDir, '')
  // Read PORT from the file itself: loadEnv lets the shell's PORT win, and the Claude preview pane starts
  // this with PORT=5173 (Vite's own port), which made /api proxy to Vite and answer 502.
  let filePort = ''
  try { filePort = (fs.readFileSync(path.join(rootDir, '.env'), 'utf8').match(/^PORT\s*=\s*"?(\d+)/m) || [])[1] || '' } catch { /* no .env: the default below */ }
  const apiPort = filePort || '5000'
  return {
    // Production is served under a sub-path (deploy/deploy.sh builds with VITE_BASE_PATH=/akanksha-ai/).
    base: process.env.VITE_BASE_PATH || '/',
    plugins: [
      react(),
      {
        name: 'feedback-widget-url',
        // 'pre': before Vite reads the page's script tags, or it trips over the placeholder.
        transformIndexHtml: {
          order: 'pre',
          handler: (html) => html.replaceAll('__FEEDBACK_WIDGET_URL__', feedbackWidgetUrl(env)),
        },
      },
    ],
    server: {
      proxy: {
        '/api': `http://localhost:${apiPort}`,
        // Local development only. The feedback widget and its API live in the separate
        // feedback-service repo; in production nginx serves them at /feedback-api on this
        // same host, so nothing is proxied there. FEEDBACK_API_URL in the root .env points
        // this at a local copy (the demo harness listens on 4200).
        '/feedback-api': {
          target: env.FEEDBACK_API_URL || 'http://localhost:4200',
          rewrite: (path) => path.replace(/^\/feedback-api/, ''),
        },
      },
    },
  }
})
