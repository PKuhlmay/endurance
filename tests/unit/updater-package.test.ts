import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { releaseFeed } from '../../src/main/update/rules'
import { updateConfigText, writeUpdateConfig } from '../../scripts/updater-package.mts'

// IDE-201, found by the update run (scripts/update-run.mts): electron-updater reads
// `app-update.yml` in the Resources folder before it downloads, for the name of its cache folder,
// also when the feed was set in code. electron-builder writes the file, @electron/packager does
// not, so without it every download of an installed app failed with ENOENT.
describe('the update configuration that goes into the app', () => {
  let folder = ''
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'endurance-update-config-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('names the repository of the feed in rules.ts and a cache folder of its own', () => {
    const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8')) as {
      repository: { url: string }
    }

    expect(updateConfigText(manifest.repository.url)).toBe(
      [
        'provider: github',
        `owner: ${releaseFeed.owner}`,
        `repo: ${releaseFeed.repo}`,
        'updaterCacheDirName: endurance-updater',
        '',
      ].join('\n'),
    )
  })

  it('accepts the forms of a GitHub URL, and nothing else', () => {
    expect(updateConfigText('https://github.com/someone/thing')).toContain('owner: someone\nrepo: thing\n')
    expect(updateConfigText('git+https://github.com/someone/thing.git')).toContain('repo: thing\n')
    expect(() => updateConfigText('https://example.org/someone/thing')).toThrow(/GitHub/)
  })

  it('is written as app-update.yml into the Resources folder', () => {
    writeUpdateConfig(folder, 'https://github.com/someone/thing.git')

    expect(readFileSync(join(folder, 'app-update.yml'), 'utf8')).toContain('owner: someone\n')
  })
})
