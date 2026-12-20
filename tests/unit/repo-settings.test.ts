// The settings of the repository that keep a mistake out of CI, the release or the public repo
// (IDE-202).
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

function ignored(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '--no-index', '-q', path], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe('files that must never reach the public repository', () => {
  it.each([
    'Certificate.p12',
    'certs/Developer.p12',
    'AuthKey_ABCDE12345.p8',
    'keys/signing.p8',
    'private.pem',
    'server.key',
    'developerID_application.cer',
    '.env',
    '.env.local',
    '.env.production',
    'apps/x/.env',
  ])('ignores %s', (path) => {
    expect(ignored(path)).toBe(true)
  })

  it('still lets an example file of the variables in', () => {
    expect(ignored('.env.example')).toBe(false)
  })

  it('does not ignore what belongs in the repository', () => {
    for (const path of ['package.json', 'scripts/sign-app.mts', 'resources/entitlements.mac.plist']) {
      expect(ignored(path), path).toBe(false)
    }
  })
})

describe('the version of Node', () => {
  it('is one exact version in .nvmrc, inside what package.json allows', () => {
    const wanted = read('.nvmrc').trim()
    expect(wanted).toMatch(/^\d+\.\d+\.\d+$/)
    const { engines } = JSON.parse(read('package.json')) as { engines: { node: string } }
    const minimum = Number(/>=(\d+)/.exec(engines.node)?.[1])
    expect(Number(wanted.split('.')[0])).toBeGreaterThanOrEqual(minimum)
  })

  it('is the one every workflow sets up, instead of the newest', () => {
    for (const file of ['ci.yml', 'release.yml', 'package.yml']) {
      const text = read(`.github/workflows/${file}`)
      expect(text, file).not.toMatch(/node-version-file: package\.json/)
      expect([...text.matchAll(/node-version-file: \.nvmrc/g)].length, file).toBe(
        [...text.matchAll(/actions\/setup-node@/g)].length,
      )
    }
  })
})

describe('the test runners in CI', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  async function playwrightConfig(ci: string): Promise<Record<string, unknown>> {
    vi.stubEnv('CI', ci)
    vi.resetModules()
    return ((await import('../../playwright.config')) as { default: Record<string, unknown> }).default
  }

  it('fails the E2E run on a test.only that was committed', async () => {
    expect((await playwrightConfig('1')).forbidOnly).toBe(true)
  })

  it('lets a developer focus a test on their own machine', async () => {
    expect((await playwrightConfig('')).forbidOnly).toBe(false)
  })

  it('stops the E2E run after ten failures in CI, never locally (IDE-204)', async () => {
    expect((await playwrightConfig('1')).maxFailures).toBe(10)
    expect((await playwrightConfig('')).maxFailures).toBe(0)
  })

  it('runs a unit test that failed once more in CI, never locally', async () => {
    vi.stubEnv('CI', '1')
    vi.resetModules()
    const inCi = (await import('../../vitest.config.mts')).default as { test?: { retry?: number } }
    expect(inCi.test?.retry).toBe(1)
    vi.stubEnv('CI', '')
    vi.resetModules()
    const local = (await import('../../vitest.config.mts')).default as { test?: { retry?: number } }
    expect(local.test?.retry).toBe(0)
  })
})

describe('the workflows (IDE-202)', () => {
  const ci = read('.github/workflows/ci.yml')

  it('uses the newest Xcode 26 of the runner, not a name that can vanish from the image', () => {
    expect(ci).not.toMatch(/Xcode_26\.3\.app/)
    expect(ci).toMatch(/find \/Applications -maxdepth 1 -name 'Xcode_26\./)
  })

  it('runs on named images, not on "latest"', () => {
    for (const file of ['ci.yml', 'release.yml', 'package.yml']) {
      expect(read(`.github/workflows/${file}`), file).not.toMatch(/runs-on:.*-latest/)
    }
  })

  it('runs once a week, so that a changed image or Electron shows before the next push', () => {
    expect(ci).toMatch(/schedule:\s*\n\s*- cron: '\d+ \d+ \* \* \d'/)
  })

  it('runs lint, types and the unit tests on every system, Windows included', () => {
    expect(ci).toMatch(/Lint, types and unit tests[\s\S]*?os: \[macos-15, ubuntu-24\.04, windows-2025\]/)
  })

  it('does not let Homebrew update itself before every install (IDE-204)', () => {
    expect(ci).toMatch(/^env:\n\s+HOMEBREW_NO_AUTO_UPDATE: '1'$/m)
  })

  it('checks the workflow files and the shell scripts with actionlint and shellcheck (IDE-204)', () => {
    expect(ci).toMatch(/go install github\.com\/rhysd\/actionlint\/cmd\/actionlint@v\d+\.\d+\.\d+/)
    expect(ci).toContain('shellcheck scripts/*.sh')
  })

  it('checks that the notices of the licenses are up to date', () => {
    expect(ci).toMatch(/pnpm notices\s*\n\s*git diff --exit-code -- src\/renderer\/public\/licenses/)
  })
})
