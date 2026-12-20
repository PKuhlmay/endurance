// `pnpm clean`: removes what the build and the tests leave in the checkout, on every system.
// `node_modules` stays.
import { rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
for (const name of ['out', 'dist', 'test-results', 'playwright-report']) {
  rmSync(join(root, name), { recursive: true, force: true })
  console.log(`Removed ${name}/`)
}
