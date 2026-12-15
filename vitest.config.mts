import { defineConfig } from 'vitest/config'

// A Windows runner starts git and writes files far slower than a Mac: a run that passed in
// 4 minutes took the same tests past 5 seconds each on the next (IDE-122).
const onWindows = process.platform === 'win32'

export default defineConfig({
  test: {
    // An explicit list, so the spikes and the Playwright tests are never picked up.
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: onWindows ? 30_000 : 5_000,
    hookTimeout: onWindows ? 30_000 : 10_000,
  },
})
