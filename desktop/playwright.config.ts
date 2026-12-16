import { defineConfig } from '@playwright/test'

/**
 * M6 E2E (Playwright _electron). 브라우저 프로젝트는 없습니다(브라우저 내려받기 없음, 2026-12-16 결정).
 * - testDir를 e2e/로 한정: Playwright 기본 testMatch는 *.test.ts도 잡으므로 Vitest 파일(test/)을 수집하지 않게.
 * - 앱 하나를 띄우는 테스트라 직렬(workers 1).
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'off', video: 'off' },
})
