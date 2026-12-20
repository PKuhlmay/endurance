import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

// A Windows runner starts git and writes files far slower than a Mac: a run that passed in
// 4 minutes took the same tests past 5 seconds each on the next (IDE-122).
const onWindows = process.platform === 'win32'

export default defineConfig({
  // So that a unit test can mount a component in jsdom (the shared notice, IDE-195).
  plugins: [vue()],
  test: {
    // An explicit list, so the spikes and the Playwright tests are never picked up.
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: onWindows ? 30_000 : 5_000,
    hookTimeout: onWindows ? 30_000 : 10_000,
    // Tests that start real shells, git and language servers fail now and then on a loaded
    // runner (three red macOS runs on 14 December, IDE-126). One more try in CI; a test that
    // only passes on it shows as retried in the output. Never locally, where it would hide a flake.
    retry: process.env['CI'] ? 1 : 0,
  },
})
