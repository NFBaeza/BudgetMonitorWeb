import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev server runs on localhost:5173. The /import API is proxied to the
// parser backend on :3000 so the browser only ever talks to one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
})
