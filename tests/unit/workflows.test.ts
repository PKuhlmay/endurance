// Checks of the workflow files as text: what a run on GitHub would show only after a push. The
// YAML is not parsed (no parser is a dependency); the files are written so that these patterns
// are stable. `actionlint` covers the syntax, see docs/release.md.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

const ci = read('.github/workflows/ci.yml')
const release = read('.github/workflows/release.yml')
const packageWorkflow = read('.github/workflows/package.yml')

describe('the package workflow (IDE-200)', () => {
  it('is the one build that CI calls (and the release, see below)', () => {
    expect(packageWorkflow).toMatch(/workflow_call:/)
    expect(ci).toContain('uses: ./.github/workflows/package.yml')
  })

  it('builds on macOS and on the Ubuntu that the AppImage is shipped from', () => {
    expect(packageWorkflow).toMatch(/os: \[macos-15, ubuntu-22\.04, windows-2025\]/)
    expect(ci).not.toMatch(/Build the AppImage/)
  })

  it('starts the package it built, for 20 s, on every system', () => {
    expect(packageWorkflow).toMatch(/node scripts\/smoke-start\.mts 20 dist\/Endurance-darwin-\*\/Endurance\.app/)
    expect(packageWorkflow).toMatch(/node scripts\/smoke-start\.mts 20 dist\/\*\.AppImage/)
    expect(packageWorkflow).toMatch(/Start-Sleep -Seconds 20/)
  })

  it('has no secrets: what it builds is not signed', () => {
    expect(packageWorkflow).not.toMatch(/secrets\./)
  })
})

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

/** The text of one job of a workflow: from `  <name>:` to the next job. */
function job(workflow: string, name: string): string {
  const start = workflow.search(new RegExp(`^  ${name}:$`, 'm'))
  expect(start, `a job "${name}"`).toBeGreaterThanOrEqual(0)
  const rest = workflow.slice(start + 1)
  const next = rest.search(/^ {2}[\w-]+:$/m)
  return next < 0 ? rest : rest.slice(0, next)
}

describe('every workflow (IDE-141)', () => {
  const all = { 'ci.yml': ci, 'release.yml': release, 'package.yml': packageWorkflow }

  it('pins every action by the full commit SHA', () => {
    for (const [name, text] of Object.entries(all)) {
      for (const [, action] of text.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)) {
        if (action?.startsWith('./')) continue
        expect(action, `${name}: ${action}`).toMatch(/@[0-9a-f]{40}$/)
      }
    }
  })

  it('checks out without leaving the token in .git/config', () => {
    for (const [name, text] of Object.entries(all)) {
      const checkouts = [...text.matchAll(/uses: actions\/checkout@/g)].length
      const guarded = [...text.matchAll(/persist-credentials: false/g)].length
      expect(guarded, `${name}: ${checkouts} checkouts`).toBe(checkouts)
    }
  })
})

describe('release.yml (IDE-141)', () => {
  let sign = ''
  let draft = ''
  beforeAll(() => {
    sign = job(release, 'sign')
    draft = job(release, 'draft')
  })

  it('builds with the package workflow, which has no secret, and signs in a job of its own', () => {
    expect(job(release, 'package')).toContain('uses: ./.github/workflows/package.yml')
    expect(job(release, 'package')).toMatch(/needs: check/)
    expect(sign).toMatch(/needs: \[check, package\]/)
  })

  it('keeps the signing secrets in the environment "release", used by the signing job alone', () => {
    expect([...release.matchAll(/^\s*environment: release$/gm)]).toHaveLength(1)
    expect(sign).toMatch(/^\s*environment: release$/m)
    expect(release.match(/secrets\.APPLE_/g)?.length).toBe(sign.match(/secrets\.APPLE_/g)?.length)
    expect(job(release, 'check')).not.toMatch(/secrets\./)
    expect(draft).not.toMatch(/secrets\.APPLE_/)
  })

  it('signs without the dependency tree and without a restored cache', () => {
    expect(sign).not.toMatch(/pnpm/)
    expect(sign).not.toMatch(/cache:/)
    expect(sign).toContain('node scripts/sign-app.mts')
    expect(sign).toContain('node scripts/make-installer.mts')
  })

  it('lets only the signing tools use the key, not every application', () => {
    expect(sign).toMatch(/security import .* -T \/usr\/bin\/codesign -T \/usr\/bin\/security/)
    expect(sign).not.toMatch(/security import [^\n]* -A /)
  })

  it('starts the signed app before the installer is made from it', () => {
    const start = sign.indexOf('node scripts/smoke-start.mts 20 dist/Endurance-darwin-')
    expect(start).toBeGreaterThan(sign.indexOf('node scripts/sign-app.mts'))
    expect(start).toBeLessThan(sign.indexOf('node scripts/make-installer.mts'))
  })

  it('makes the draft only from signed Mac files and the other systems, and only when all passed', () => {
    expect(draft).toMatch(/needs: \[check, package, sign\]/)
    expect(draft).toContain('pattern: installer-*')
  })

  // IDE-201: a feed that does not fit its installer makes every update of that system fail, and a
  // published release is not changed afterwards, so the draft is the last place to notice.
  it('checks the update files against the installers before anything is released', () => {
    const check = draft.indexOf('node scripts/check-release-files.mts files')
    expect(check).toBeGreaterThan(draft.indexOf('pattern: installer-*'))
    expect(check).toBeLessThan(draft.indexOf('sha256sum'))
    expect(check).toBeLessThan(draft.indexOf('gh release create'))
    // The script needs a Node that runs TypeScript files; the runner's own is older.
    expect(draft).toMatch(/uses: actions\/setup-node@[0-9a-f]{40}[^\n]*\n\s+with:\n\s+node-version-file: \.nvmrc/)
  })

  it('names no architecture in the signing job: it follows the machine that runs it', () => {
    expect(sign).not.toMatch(/arm64/)
  })

  it('attests where the files come from, and does not overwrite a published release', () => {
    expect(draft).toMatch(/uses: actions\/attest-build-provenance@[0-9a-f]{40}/)
    expect(draft).toMatch(/attestations: write/)
    expect(draft).toContain('isDraft')
  })
})

describe('what the build is made from (IDE-141)', () => {
  const manifest = JSON.parse(read('package.json')) as {
    packageManager: string
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
  }

  it('pins pnpm with the hash of its package', () => {
    expect(manifest.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/)
  })

  it('names every dependency by its exact version', () => {
    const loose = Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
      .filter(([, version]) => !/^\d+\.\d+\.\d+$/.test(version))
      .map(([name, version]) => `${name} ${version}`)
    expect(loose).toEqual([])
  })

  it('waits a day before a new version of a package is taken', () => {
    expect(read('pnpm-workspace.yaml')).toMatch(/^minimumReleaseAge: \d{4,}$/m)
  })

  it('has Dependabot look at the packages and at the actions', () => {
    const dependabot = read('.github/dependabot.yml')
    expect(dependabot).toMatch(/package-ecosystem: npm/)
    expect(dependabot).toMatch(/package-ecosystem: github-actions/)
  })
})
