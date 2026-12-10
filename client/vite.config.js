import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export default defineConfig(({ mode }) => {
  // Local API port comes from the root .env. macOS AirPlay often holds 5000.
  const env = loadEnv(mode, rootDir, '')
  const apiPort = env.PORT || '5000'
  return {
    // Production is served under a sub-path (deploy/deploy.sh builds with VITE_BASE_PATH=/akanksha-ai/).
    base: process.env.VITE_BASE_PATH || '/',
    plugins: [react()],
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
