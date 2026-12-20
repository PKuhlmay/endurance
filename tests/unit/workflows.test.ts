// Checks of the workflow files as text: what a run on GitHub would show only after a push. The
// YAML is not parsed (no parser is a dependency); the files are written so that these patterns
// are stable. `actionlint` covers the syntax, see docs/release.md.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

const ci = read('.github/workflows/ci.yml')
const release = read('.github/workflows/release.yml')

describe('ci.yml (IDE-199)', () => {
  it('cancels a running run only for a pull request, never on main', () => {
    expect(ci).toMatch(/cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/)
  })

  it('gives every push to main a group of its own, so that no commit loses its result', () => {
    expect(ci).toMatch(/group:\s*ci-\$\{\{\s*github\.event_name == 'pull_request' && github\.ref \|\| github\.sha\s*\}\}/)
  })
})

describe('release.yml (IDE-199)', () => {
  it('lets the check job ask GitHub for the CI result of the tagged commit', () => {
    expect(release).toContain('node scripts/release-gate.mts')
    expect(release).toMatch(/actions:\s*read/)
  })
})
