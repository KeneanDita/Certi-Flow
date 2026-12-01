import { defineConfig, devices } from '@playwright/test';

/** Needs `docker compose up -d`, `npm run db:migrate`, and `npm run db:seed` first. */
const ci = Boolean(process.env.CI);
export default defineConfig({
  testDir: '.',
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: devices['Desktop Chrome'] }],
  webServer: [
    {
      command: 'npm run dev -w @certiflow/api',
      cwd: '..',
      url: 'http://127.0.0.1:3000/health',
      // Parallel tests share one address, which would trip the sign-in limit.
      env: { RATE_LIMIT_AUTH: '1000', RATE_LIMIT_LOOKUP: '1000' },
      reuseExistingServer: !ci,
    },
    {
      command: 'npm run dev -w @certiflow/worker',
      cwd: '..',
      wait: { stdout: /worker started/ },
    },
    {
      command: 'npm run dev -w @certiflow/web',
      cwd: '..',
      url: 'http://localhost:5173',
      reuseExistingServer: !ci,
    },
  ],
});
