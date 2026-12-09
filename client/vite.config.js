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
      },
    },
  }
})
