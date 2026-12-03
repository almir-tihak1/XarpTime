import { defineConfig } from '@playwright/test'

// Uses the Edge that comes with Windows, so no extra browser is downloaded.
// Needs PostgreSQL running (docker compose up -d). Starts the API and the web app if they are not running yet.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  use: { baseURL: 'http://localhost:5180', channel: 'msedge', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true } },
  ],
  webServer: [
    { command: 'dotnet run --project ../backend/src/XarpTime.Api --launch-profile http', url: 'http://localhost:5080/health', reuseExistingServer: true, timeout: 120_000 },
    { command: 'npm run dev', url: 'http://localhost:5180', reuseExistingServer: true },
  ],
})
