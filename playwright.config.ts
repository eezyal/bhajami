import path from 'node:path';
import { defineConfig } from '@playwright/test';
import type { E2EProjectOptions } from './tests/e2e/fixtures';

const E2E_PORT = Number(process.env.PLAYWRIGHT_PORT || 3100);
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${E2E_PORT}`;
const E2E_DATA_DIR = path.resolve(__dirname, '.playwright-data');

export default defineConfig<E2EProjectOptions>({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 3,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      animations: 'disabled',
      maxDiffPixelRatio: 0.02,
      scale: 'device',
    },
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  snapshotPathTemplate: '{testDir}/__snapshots__/{testFilePath}/{projectName}-{arg}{ext}',
  globalSetup: './tests/e2e/seed-e2e-data.ts',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop-light',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        isMobile: false,
        hasTouch: false,
        colorScheme: 'light',
        bhajamiTheme: 'stillness-minimal',
        deterministicVisual: true,
      },
    },
    {
      name: 'desktop-dark',
      testMatch: /visual-baselines\.spec\.ts/,
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        isMobile: false,
        hasTouch: false,
        colorScheme: 'dark',
        bhajamiTheme: 'evening-sanctuary',
        deterministicVisual: true,
      },
    },
    {
      name: 'mobile-light',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'light',
        bhajamiTheme: 'stillness-minimal',
        deterministicVisual: true,
      },
    },
    {
      name: 'mobile-dark',
      testMatch: /visual-baselines\.spec\.ts/,
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
        bhajamiTheme: 'evening-sanctuary',
        deterministicVisual: true,
      },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: 'npm run build && npm run start',
        url: `${BASE_URL}/api/health`,
        timeout: 180_000,
        reuseExistingServer: process.env.PW_REUSE_SERVER === '1',
        env: {
          ...process.env,
          NEXT_DIST_DIR: '.next-e2e',
          PORT: String(E2E_PORT),
          DISABLE_CLOUD_FIRESTORE_SYNC: '1',
          BHAJAMI_DATA_DIR: E2E_DATA_DIR,
          BHAJAMI_E2E_SHUFFLE_SEED: '424242',
          LOCAL_ARCHIVE_ENABLED: 'false',
          NEXT_PUBLIC_E2E_LOCAL_AUTH: '1',
          GOOGLE_APPLICATION_CREDENTIALS: '',
          FIREBASE_SERVICE_ACCOUNT_JSON: '',
          NEXT_PUBLIC_FIREBASE_API_KEY: '',
          GMAIL_USER: '',
          GMAIL_APP_PASSWORD: '',
          RESEND_API_KEY: '',
          GEMINI_API_KEY: '',
        },
      },
});
