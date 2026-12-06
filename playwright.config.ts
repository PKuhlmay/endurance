import { defineConfig } from '@playwright/test'

const inCi = Boolean(process.env.CI)

export default defineConfig({
  testDir: 'tests/e2e',
  // Every test starts its own Electron app; one at a time keeps window focus predictable.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // In CI one retry at most. A test that only passes on it is marked flaky in the report.
  retries: inCi ? 1 : 0,
  reporter: inCi ? [['list'], ['html', { open: 'never' }]] : 'list',
})
