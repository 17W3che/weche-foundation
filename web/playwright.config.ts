import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against `next dev` (not a production build) because the one-time code has to be readable:
 * E2E_CODE_FILE switches on a file-based code sender that is refused in production (see codeSender.ts).
 * The database is the local development database; the seeded accounts must exist (`npm run db:seed`).
 */
const PORT = 3107;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  // One database and one code file are shared, so tests run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx next dev --port ${PORT}`,
    url: `${BASE_URL}/sign-in`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://localhost:5432/weche_dev',
      AUTH_SECRET: process.env.AUTH_SECRET ?? 'dev-only-secret-change-me-0123456789abcdef',
      APP_URL: BASE_URL,
      E2E_CODE_FILE: '.e2e/last-code.json', // same default as tests/e2e/helpers/db.ts
      E2E_MAIL_FILE: '.e2e/mail.json', // same default as tests/e2e/helpers/db.ts
      NODE_ENV: 'development',
    },
  },
});
