import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const port = '5199'
const host = 'http://127.0.0.1:' + port
export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  use: {
    baseURL: host,
    viewport: { width: 1440, height: 880 },
    trace: 'retain-on-failure',
    launchOptions: process.env.SAGENT_TEST_CHROMIUM ? { executablePath: process.env.SAGENT_TEST_CHROMIUM } : undefined,
  },
  webServer: {
    command: 'pnpm build && pnpm start',
    url: host + '/api/auth',
    env: { SAGENT_DEMO_DATA_DIR: mkdtempSync(join(tmpdir(), 'sagent-browser-')), SAGENT_DEMO: '1', SAGENT_PORT: port, SAGENT_ORIGIN: host },
    reuseExistingServer: false,
  },
})
