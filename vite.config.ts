import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * The hosted web build's Content-Security-Policy, as a <meta> tag (the desktop
 * app has its own in tauri.conf.json). Only Google Sheets is reached, for
 * benchmarks. Left out when Tauri runs the build (it sets TAURI_ENV_PLATFORM):
 * a second policy would block the app's IPC and video URLs.
 */
const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://docs.google.com https://*.googleusercontent.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

const webCsp = (): Plugin => ({
  name: 'hone-web-csp',
  apply: (_, env) => env.command === 'build' && !process.env.TAURI_ENV_PLATFORM,
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: WEB_CSP }, injectTo: 'head-prepend' }],
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), webCsp()],
  // Tauri expects a fixed dev port and needs its own output visible.
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
})
