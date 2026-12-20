import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkReleaseFiles, expectedReleaseFiles } from '../../scripts/check-release-files.mts'
import {
  describeUpdateFile,
  parseUpdateFeed,
  updateFeedText,
  writeUpdateFeed,
} from '../../scripts/update-feed.mts'

const version = '1.9.0'

describe('reading a feed file back', () => {
  it('gives what updateFeedText wrote', () => {
    const text = updateFeedText({
      version,
      releaseDate: new Date('2026-12-14T10:00:00.000Z'),
      file: { name: 'Endurance_1.9.0_macOS-arm64.zip', sha512: 'abc+/=', size: 1234 },
    })

    expect(parseUpdateFeed(text)).toEqual({
      version,
      file: { name: 'Endurance_1.9.0_macOS-arm64.zip', sha512: 'abc+/=', size: 1234 },
      path: 'Endurance_1.9.0_macOS-arm64.zip',
      sha512: 'abc+/=',
    })
  })

  it('refuses a text that is not a feed of this shape', () => {
    expect(() => parseUpdateFeed('')).toThrow(/version/)
    expect(() => parseUpdateFeed('version: 1.9.0\nfiles:\n')).toThrow(/url/)
  })
})

describe('the files of a release', () => {
  let folder = ''
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'endurance-release-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  /** The files of a release as the three systems leave them, made by the code that makes them. */
  function completeRelease(): void {
    const { installers, feeds } = expectedReleaseFiles(version)
    for (const name of installers) writeFileSync(join(folder, name), `content of ${name}`)
    for (const { feed, installer, platform, arch } of feeds) {
      expect(feed).toMatch(/^latest.*\.yml$/)
      writeUpdateFeed(join(folder, installer), { version, platform, arch })
    }
  }

  it('names the installers of the three systems and a feed for each system', () => {
    const { installers, feeds } = expectedReleaseFiles(version)

    expect(installers).toEqual([
      'Endurance_1.9.0_macOS-arm64.dmg',
      'Endurance_1.9.0_macOS-arm64.zip',
      'Endurance_1.9.0_Linux-x64.AppImage',
      'Endurance_1.9.0_Windows-x64-setup.exe',
    ])
    expect(feeds.map(({ feed, installer }) => [feed, installer])).toEqual([
      ['latest-mac.yml', 'Endurance_1.9.0_macOS-arm64.zip'],
      ['latest-linux.yml', 'Endurance_1.9.0_Linux-x64.AppImage'],
      ['latest.yml', 'Endurance_1.9.0_Windows-x64-setup.exe'],
    ])
  })

  it('finds nothing wrong with a complete release', () => {
    completeRelease()

    expect(checkReleaseFiles(folder, version)).toEqual([])
  })

  it('reports an installer that is missing, and the feed that names it', () => {
    completeRelease()
    rmSync(join(folder, 'Endurance_1.9.0_Windows-x64-setup.exe'))

    expect(checkReleaseFiles(folder, version)).toEqual([
      'Endurance_1.9.0_Windows-x64-setup.exe is missing.',
      'latest.yml names Endurance_1.9.0_Windows-x64-setup.exe, which is not in the release.',
    ])
  })

  it('reports a feed that is missing', () => {
    completeRelease()
    rmSync(join(folder, 'latest-mac.yml'))

    expect(checkReleaseFiles(folder, version)).toEqual(['latest-mac.yml is missing.'])
  })

  it('reports an installer that was changed after its feed was written', () => {
    completeRelease()
    writeFileSync(join(folder, 'Endurance_1.9.0_Linux-x64.AppImage'), 'another content, other size')

    expect(checkReleaseFiles(folder, version)).toEqual([
      'latest-linux.yml: the size of Endurance_1.9.0_Linux-x64.AppImage is 27, the feed says 45.',
      'latest-linux.yml: the SHA-512 of Endurance_1.9.0_Linux-x64.AppImage is not the one the feed says.',
    ])
  })

  it('reports a changed content of the same size', () => {
    completeRelease()
    writeFileSync(join(folder, 'Endurance_1.9.0_macOS-arm64.zip'), 'content of Endurance_1.9.0_macOS-arm64.ZIP')

    expect(checkReleaseFiles(folder, version)).toEqual([
      'latest-mac.yml: the SHA-512 of Endurance_1.9.0_macOS-arm64.zip is not the one the feed says.',
    ])
  })

  it('reports a feed of another version', () => {
    completeRelease()
    const file = describeUpdateFile(join(folder, 'Endurance_1.9.0_Windows-x64-setup.exe'))
    writeFileSync(join(folder, 'latest.yml'), updateFeedText({ version: '1.8.9', releaseDate: new Date(), file }))

    expect(checkReleaseFiles(folder, version)).toEqual(['latest.yml says version 1.8.9, the release is 1.9.0.'])
  })

  it('reports a feed that names the wrong installer', () => {
    completeRelease()
    // The dmg is what a Mac user downloads, but Squirrel.Mac needs the zip.
    writeUpdateFeed(join(folder, 'Endurance_1.9.0_macOS-arm64.dmg'), { version, platform: 'darwin', arch: 'arm64' })

    expect(checkReleaseFiles(folder, version)).toEqual([
      'latest-mac.yml names Endurance_1.9.0_macOS-arm64.dmg, it has to name Endurance_1.9.0_macOS-arm64.zip.',
    ])
  })

  it('reports a file that does not belong, such as an installer of another architecture', () => {
    completeRelease()
    writeFileSync(join(folder, 'Endurance_1.9.0_macOS-x64.dmg'), 'x')

    expect(checkReleaseFiles(folder, version)).toEqual(['Endurance_1.9.0_macOS-x64.dmg is not a file of this release.'])
    expect(readdirSync(folder)).toContain('Endurance_1.9.0_macOS-x64.dmg')
  })
})
