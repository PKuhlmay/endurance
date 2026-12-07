import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { releaseAssetName } from '../../scripts/release-assets.mts'

describe('the names of the files of a release', () => {
  it('names the system, the architecture and the kind of file', () => {
    expect(releaseAssetName({ version: '1.5.0', platform: 'darwin', arch: 'arm64', extension: 'dmg' })).toBe(
      'Endurance_1.5.0_macOS-arm64.dmg',
    )
    expect(releaseAssetName({ version: '1.5.0', platform: 'linux', arch: 'x64', extension: 'AppImage' })).toBe(
      'Endurance_1.5.0_Linux-x64.AppImage',
    )
    expect(
      releaseAssetName({ version: '1.5.0', platform: 'win32', arch: 'x64', kind: 'setup', extension: 'exe' }),
    ).toBe('Endurance_1.5.0_Windows-x64-setup.exe')
  })

  it('refuses a system it has no name for', () => {
    expect(() =>
      releaseAssetName({ version: '1.5.0', platform: 'freebsd', arch: 'x64', extension: 'tar.gz' }),
    ).toThrow('freebsd')
  })
})

describe('the release notes from the changelog', () => {
  let folder = ''
  const changelog = (): string => join(folder, 'CHANGELOG.md')
  const section = (version: string): string =>
    execFileSync('sh', [resolve('scripts/changelog-section.sh'), version, changelog()], { encoding: 'utf8' })

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'endurance-changelog-'))
    writeFileSync(
      changelog(),
      [
        '# Changelog',
        '',
        '## 1.5.0 - 2026-12-07',
        '',
        '### English',
        '',
        '- First.',
        '',
        '### Deutsch',
        '',
        '- Erstens.',
        '',
        '## [1.4.0]',
        '',
        '- Older.',
        '',
      ].join('\n'),
    )
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('gives the text of the version, without its heading and without the next version', () => {
    const notes = section('1.5.0')
    expect(notes).toBe('### English\n\n- First.\n\n### Deutsch\n\n- Erstens.\n\n')
  })

  it('finds a version whose heading has brackets', () => {
    expect(section('1.4.0')).toBe('- Older.\n')
  })

  it('gives nothing for a version that is not in the changelog', () => {
    expect(section('9.9.9')).toBe('')
    expect(section('1.5')).toBe('')
  })
})
