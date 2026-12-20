import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  // Read only the API port. Server credentials are never exposed to client code.
  const backend = loadEnv(mode, fileURLToPath(new URL('../server', import.meta.url)), 'PORT')
  const port = backend.PORT || '5000'
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('server/.env PORT must be an integer between 1 and 65535')
  }
  return {
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://localhost:${port}`,
        changeOrigin: true
      }
    }
  }
  }
})
