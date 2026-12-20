// The feed that installed apps ask for an update (IDE-188). electron-updater reads the GitHub
// release that is marked as the latest, fetches the `latest*.yml` that belongs to the system, and
// downloads the file it names from the same release. electron-builder writes these files only
// when it publishes; the installers here are made without that (`publish: 'never'`, and on a Mac
// without electron-builder at all), so this writes them, in the same format.
import { createHash } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export interface UpdateFile {
  /** The name of the file as it is uploaded to the release. */
  name: string
  /** SHA-512 of the file, as base64. */
  sha512: string
  size: number
}

/**
 * The file that electron-updater asks for. A Mac and Windows have one name whatever the
 * architecture (the files inside name theirs); on Linux, other than x64 add the architecture.
 */
export function updateFeedName(platform: string, arch: string): string {
  if (platform === 'darwin') return 'latest-mac.yml'
  if (platform === 'win32') return 'latest.yml'
  if (platform === 'linux') return arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`
  throw new Error(`No update feed for the platform "${platform}".`)
}

export function updateFeedText({
  version,
  releaseDate,
  file,
}: {
  version: string
  releaseDate: Date
  file: UpdateFile
}): string {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${file.name}`,
    `    sha512: ${file.sha512}`,
    `    size: ${file.size}`,
    `path: ${file.name}`,
    `sha512: ${file.sha512}`,
    `releaseDate: '${releaseDate.toISOString()}'`,
    '',
  ].join('\n')
}

/**
 * Reads a feed file back, the shape `updateFeedText` writes: one file, the same one under
 * `path`. Throws for anything else, so that a feed that is not what the release makes is
 * noticed (check-release-files.mts).
 */
export function parseUpdateFeed(text: string): {
  version: string
  file: UpdateFile
  path: string
  sha512: string
} {
  const value = (key: string, indent: string): string => {
    const match = new RegExp(`^${indent}${key}: (.+)$`, 'm').exec(text)
    if (match?.[1] === undefined) throw new Error(`The feed has no "${key}".`)
    return match[1].trim()
  }
  const version = value('version', '')
  const name = value('- url', '  ')
  const sha512 = value('sha512', '    ')
  const size = Number(value('size', '    '))
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('The feed has no usable "size".')
  return { version, file: { name, sha512, size }, path: value('path', ''), sha512: value('sha512', '') }
}

export function describeUpdateFile(path: string): UpdateFile {
  return {
    name: basename(path),
    sha512: createHash('sha512').update(readFileSync(path)).digest('base64'),
    size: statSync(path).size,
  }
}

/**
 * Writes the feed for `path`, the installer that the system's updater downloads (the zip of the
 * app on a Mac, the setup program on Windows, the AppImage on Linux), next to it. Returns the
 * file that was written.
 */
export function writeUpdateFeed(
  path: string,
  { version, platform, arch }: { version: string; platform: string; arch: string },
): string {
  const file = describeUpdateFile(path)
  // GitHub turns a space in the name of an asset into a dot: the feed would name a file that is
  // not there. The names of release-assets.mts have none.
  if (/\s/.test(file.name)) throw new Error(`"${file.name}" has a space in its name; GitHub would rename it.`)
  const feed = join(dirname(path), updateFeedName(platform, arch))
  writeFileSync(feed, updateFeedText({ version, releaseDate: new Date(), file }))
  return feed
}
