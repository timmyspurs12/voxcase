import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The browser calls the VoxCase server's read-only API through relative /api
// URLs; in development and preview, Vite forwards them to the server. The
// proxy only forwards: it never adds a dashboard token or any other
// credential, so every request still needs the token the user typed in.
// VOXCASE_API_TARGET is read here, in Node, and is not exposed to the
// browser bundle (only VITE_-prefixed variables are).
const apiTarget = process.env.VOXCASE_API_TARGET || 'http://127.0.0.1:8000'
const proxy = {
  '/api': { target: apiTarget, changeOrigin: false },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    proxy,
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    proxy,
  },
})
