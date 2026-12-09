import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => ({
  // The demo on GitHub Pages lives under /XarpTime/; it answers the API in the browser (src/demo).
  base: mode === 'demo' ? '/XarpTime/' : '/',
  plugins: [react()],
  server: {
    port: 5180,
    strictPort: true,
    // In production the API serves this app from the same address; in development we imitate that.
    proxy: { '/api': 'http://localhost:5080' },
  },
  // One bundle of about 600 kB (170 kB compressed) is fine for an internal app that the browser keeps for a year.
  // Every asset stays a file of its own: the API's Content-Security-Policy does not allow fonts as data: addresses.
  build: { chunkSizeWarningLimit: 800, assetsInlineLimit: 0 },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
  },
}))
