import { defineConfig } from '@playwright/test'
import { ignoredOnWindows, skippedOnWindows } from './tests/e2e/windows-gaps'

const inCi = Boolean(process.env.CI)
const onWindows = process.platform === 'win32'

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export default defineConfig({
  testDir: 'tests/e2e',
  // The specs that Windows does not run yet (IDE-122); the list says why.
  testIgnore: onWindows ? Object.keys(ignoredOnWindows).map((name) => `**/${name}.spec.ts`) : [],
  grepInvert:
    onWindows && Object.keys(skippedOnWindows).length > 0
      ? new RegExp(Object.keys(skippedOnWindows).map(escape).join('|'))
      : undefined,
  // A `test.only` that was committed would let the run pass with one test (IDE-202).
  forbidOnly: inCi,
  // Every test starts its own Electron app; one at a time keeps window focus predictable.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // A broken build fails every spec; in CI the run ends after ten failures instead of using the
  // 90 minutes of the job (IDE-204).
  maxFailures: inCi ? 10 : 0,
  // In CI one retry at most. A test that only passes on it is marked flaky in the report.
  retries: inCi ? 1 : 0,
  // `github` puts a failure on the changed line of the run page.
  reporter: inCi ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
})
