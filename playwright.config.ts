import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const chromePath = '/usr/bin/google-chrome';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  retries: 0,
  use: {
    baseURL: process.env.APP_URL ?? 'http://localhost:3000',
    headless: true,
    launchOptions: fs.existsSync(chromePath) ? { executablePath: chromePath } : undefined,
  },
});
