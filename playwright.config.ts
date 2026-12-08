import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

function findLocalChromium(): string | undefined {
  const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  const entries = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
  for (const dir of entries) {
    const candidates = [
      path.join(cacheDir, dir, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
      path.join(cacheDir, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      path.join(cacheDir, dir, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }
  return undefined;
}

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || findLocalChromium();
const externalWeb = process.env.PLAYWRIGHT_BASE_URL;
const externalApi = process.env.PLAYWRIGHT_API_URL;
const apiUrl = externalApi || 'http://127.0.0.1:4000';
const legacy = process.env.PLAYWRIGHT_LEGACY_BACKEND === '1';

const apiCommand = legacy
  ? 'DATABASE_URL=sqlite://:memory: PORT=4000 QUICK_MATCH_MIN_WAIT_MS=600 ONLINE_MATCH_MIN_WAIT_MS=800 MATCHMAKING_TICK_MS=300 AI_THINK_MS=250 npm --workspace=server run start'
  : 'PORT=4000 HOST=127.0.0.1 QUICK_MATCH_MIN_WAIT_MS=600 ONLINE_MATCH_MIN_WAIT_MS=800 MATCHMAKING_TICK_MS=200 AI_THINK_MS=250 npm run dev:server';

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: externalWeb || 'http://127.0.0.1:5174',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  webServer: externalWeb ? undefined : [
    ...(!externalApi ? [{
      command: apiCommand,
      url: `${apiUrl}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    }] : []),
    {
      command: 'npm --workspace=client run dev -- --host 127.0.0.1 --port 5174 --strictPort',
      env: { MONOPOLY_API_PROXY: apiUrl },
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
