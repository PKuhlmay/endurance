import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  describeUpdateFile,
  updateFeedName,
  updateFeedText,
  writeUpdateFeed,
} from '../../scripts/update-feed.mts'

describe('the feed files that electron-updater reads', () => {
  let folder = ''
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'endurance-feed-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('has the name that electron-updater asks for on each system', () => {
    expect(updateFeedName('darwin', 'arm64')).toBe('latest-mac.yml')
    expect(updateFeedName('win32', 'x64')).toBe('latest.yml')
    expect(updateFeedName('linux', 'x64')).toBe('latest-linux.yml')
    expect(updateFeedName('linux', 'arm64')).toBe('latest-linux-arm64.yml')
    expect(() => updateFeedName('freebsd', 'x64')).toThrow('freebsd')
  })

  it('names the version, the file, its checksum and its size, as electron-builder does', () => {
    expect(
      updateFeedText({
        version: '1.8.0',
        releaseDate: new Date('2026-12-14T10:00:00.000Z'),
        file: { name: 'Endurance_1.8.0_macOS-arm64.zip', sha512: 'abc+/=', size: 1234 },
      }),
    ).toBe(
      [
        'version: 1.8.0',
        'files:',
        '  - url: Endurance_1.8.0_macOS-arm64.zip',
        '    sha512: abc+/=',
        '    size: 1234',
        'path: Endurance_1.8.0_macOS-arm64.zip',
        'sha512: abc+/=',
        "releaseDate: '2026-12-14T10:00:00.000Z'",
        '',
      ].join('\n'),
    )
  })

  it('takes the checksum as base64 of SHA-512, and the size, from the file itself', () => {
    const file = join(folder, 'Endurance_1.8.0_Linux-x64.AppImage')
    writeFileSync(file, 'the content of the file')

    expect(describeUpdateFile(file)).toEqual({
      name: 'Endurance_1.8.0_Linux-x64.AppImage',
      sha512: createHash('sha512').update('the content of the file').digest('base64'),
      size: 23,
    })
  })

  it('writes the feed next to the installer, with the exact name of the file as it is uploaded', () => {
    const file = join(folder, 'Endurance_1.8.0_Windows-x64-setup.exe')
    writeFileSync(file, 'setup')

    const feed = writeUpdateFeed(file, { version: '1.8.0', platform: 'win32', arch: 'x64' })

    expect(feed).toBe(join(folder, 'latest.yml'))
    const text = readFileSync(feed, 'utf8')
    expect(text).toContain('  - url: Endurance_1.8.0_Windows-x64-setup.exe\n')
    expect(text).toContain(`sha512: ${createHash('sha512').update('setup').digest('base64')}\n`)
    expect(text).toContain('    size: 5\n')
  })

  // GitHub turns a space in the name of an asset into a dot, so the feed would name a file
  // that does not exist.
  it('refuses a file whose name GitHub would change', () => {
    const file = join(folder, 'Endurance 1.8.0.zip')
    writeFileSync(file, 'x')

    expect(() => writeUpdateFeed(file, { version: '1.8.0', platform: 'darwin', arch: 'arm64' })).toThrow(
      'Endurance 1.8.0.zip',
    )
  })
})
