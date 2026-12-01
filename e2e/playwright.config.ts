import { defineConfig } from '@playwright/test';

const externalUrl = process.env.PLAYWRIGHT_BASE_URL;

export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: externalUrl || 'http://localhost:4000',
    trace: 'retain-on-failure',
  },
  ...(externalUrl
    ? {}
    : {
        webServer: {
          command: 'npm run start --workspace=server',
          cwd: '..',
          url: 'http://localhost:4000/api/health',
          reuseExistingServer: true,
          timeout: 30_000,
        },
      }),
});
