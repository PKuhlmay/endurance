import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // An explicit list, so the spikes and the Playwright tests are never picked up.
    include: ['tests/unit/**/*.test.ts'],
  },
})
