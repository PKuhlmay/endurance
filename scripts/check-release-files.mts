// The last check before a draft release is made (IDE-201): the files that were collected from the
// three systems are the files of one release, and each update file (`latest*.yml`) describes the
// installer it names, byte for byte. Installed apps read these files: one that names a file that
// is not there, or whose checksum does not fit, makes every update of that system fail, and a
// published release is not changed afterwards. Needs nothing but Node: the draft job installs no
// packages. Usage: node scripts/check-release-files.mts <folder> <version>
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { releaseAssetName } from './release-assets.mts'
import { describeUpdateFile, parseUpdateFeed, updateFeedName } from './update-feed.mts'

interface ExpectedFeed {
  feed: string
  /** The installer that the system's updater downloads. */
  installer: string
  platform: string
  arch: string
}

/**
 * What a release holds: the files of the three runners of package.yml (a Mac with Apple Silicon,
 * Linux and Windows on x64), and the feed of each system.
 */
export function expectedReleaseFiles(version: string): { installers: string[]; feeds: ExpectedFeed[] } {
  const dmg = releaseAssetName({ version, platform: 'darwin', arch: 'arm64', extension: 'dmg' })
  const zip = releaseAssetName({ version, platform: 'darwin', arch: 'arm64', extension: 'zip' })
  const appImage = releaseAssetName({ version, platform: 'linux', arch: 'x64', extension: 'AppImage' })
  const setup = releaseAssetName({ version, platform: 'win32', arch: 'x64', kind: 'setup', extension: 'exe' })
  return {
    installers: [dmg, zip, appImage, setup],
    feeds: [
      { feed: updateFeedName('darwin', 'arm64'), installer: zip, platform: 'darwin', arch: 'arm64' },
      { feed: updateFeedName('linux', 'x64'), installer: appImage, platform: 'linux', arch: 'x64' },
      { feed: updateFeedName('win32', 'x64'), installer: setup, platform: 'win32', arch: 'x64' },
    ],
  }
}

/** What is wrong with the files in `folder` as the release of `version`; empty if nothing is. */
export function checkReleaseFiles(folder: string, version: string): string[] {
  const { installers, feeds } = expectedReleaseFiles(version)
  const problems: string[] = []
  const present = (name: string): boolean => existsSync(join(folder, name))

  for (const name of [...installers, ...feeds.map(({ feed }) => feed)]) {
    if (!present(name)) problems.push(`${name} is missing.`)
  }

  for (const { feed, installer } of feeds) {
    if (!present(feed)) continue
    let described
    try {
      described = parseUpdateFeed(readFileSync(join(folder, feed), 'utf8'))
    } catch (error) {
      problems.push(`${feed}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if (described.version !== version) {
      problems.push(`${feed} says version ${described.version}, the release is ${version}.`)
    }
    if (described.file.name !== installer) {
      problems.push(`${feed} names ${described.file.name}, it has to name ${installer}.`)
      continue
    }
    if (described.path !== described.file.name || described.sha512 !== described.file.sha512) {
      problems.push(`${feed}: "path" and "sha512" are not those of the file under "files".`)
    }
    if (!present(installer)) {
      problems.push(`${feed} names ${installer}, which is not in the release.`)
      continue
    }
    const actual = describeUpdateFile(join(folder, installer))
    if (actual.size !== described.file.size) {
      problems.push(
        `${feed}: the size of ${installer} is ${actual.size}, the feed says ${described.file.size}.`,
      )
    }
    if (actual.sha512 !== described.file.sha512) {
      problems.push(`${feed}: the SHA-512 of ${installer} is not the one the feed says.`)
    }
  }

  const expected = new Set([...installers, ...feeds.map(({ feed }) => feed)])
  for (const name of readdirSync(folder).sort()) {
    if (!name.startsWith('.') && !expected.has(name)) problems.push(`${name} is not a file of this release.`)
  }
  return problems
}

if (import.meta.main) {
  const [folder, version] = process.argv.slice(2)
  if (!folder || !version) {
    console.error('Usage: node scripts/check-release-files.mts <folder> <version>')
    process.exit(2)
  }
  const problems = checkReleaseFiles(folder, version)
  for (const problem of problems) console.error(`::error::${problem}`)
  if (problems.length > 0) process.exit(1)
  console.log(`The files of ${version} are complete, and each update file fits its installer.`)
}
