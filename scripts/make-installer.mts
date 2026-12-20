// `pnpm release`: after `pnpm build`, puts the built app in a disk image, the installer:
// open it and drag Endurance onto the Applications folder next to it, and in a zip with the feed
// for updates (update-feed.mts). Like the app, the image is only signed and notarized when the
// environment names a Developer ID (apple-signing.mts); without one it is for this Mac only.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildArch, builtApp, bundleId, bundleName, outputFolder, readBundleId } from './app-bundle.mts'
import { appleSettings } from './apple-settings.mts'
import { notarize, signImage } from './apple-signing.mts'
import { requireCleanTree } from './clean-tree.mts'
import { releaseAssetName } from './release-assets.mts'
import { writeUpdateFeed } from './update-feed.mts'

const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  version: string
}

const volumeName = `${bundleName} ${version}`
// The architecture the app was built for (app-bundle.mts), not a fixed one: on an Intel Mac this
// makes an x64 image under an x64 name, which the updater of an Apple Silicon Mac does not take.
const image = join(
  outputFolder,
  releaseAssetName({ version, platform: 'darwin', arch: buildArch, extension: 'dmg' }),
)
// The same app in a zip, for the updater of installed apps (and `latest-mac.yml` next to it).
const archive = join(
  outputFolder,
  releaseAssetName({ version, platform: 'darwin', arch: buildArch, extension: 'zip' }),
)

/** The version in the Info.plist of the app that was built: it has to be the one of the name. */
function builtVersion(app: string): string {
  return execFileSync(
    'plutil',
    ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(app, 'Contents', 'Info.plist')],
    { encoding: 'utf8' },
  ).trim()
}

if (builtVersion(builtApp) !== version) {
  throw new Error(
    `${builtApp} ist Version ${builtVersion(builtApp)}, package.json sagt ${version}. Zuerst „pnpm build“.`,
  )
}
// An image that is signed and sent to Apple comes from a commit (IDE-204).
if (appleSettings(process.env)) requireCleanTree(root, process.env)

const work = mkdtempSync(join(tmpdir(), 'endurance-installer-'))
try {
  // What the image shows: the app, and the Applications folder to drag it to. ditto keeps the
  // signature of the bundle.
  const stage = join(work, 'stage')
  mkdirSync(stage)
  execFileSync('/usr/bin/ditto', [builtApp, join(stage, `${bundleName}.app`)])
  symlinkSync('/Applications', join(stage, 'Applications'))

  mkdirSync(outputFolder, { recursive: true })
  rmSync(image, { force: true })
  execFileSync(
    '/usr/bin/hdiutil',
    ['create', '-volname', volumeName, '-srcfolder', stage, '-fs', 'HFS+', '-format', 'UDZO', '-ov', image],
    { stdio: 'inherit' },
  )

  // With a Developer ID in the environment: the image is signed, and with an API key notarized
  // and stapled. The app inside was notarized by `pnpm build`.
  const apple = appleSettings(process.env)
  if (apple) {
    signImage(image, apple)
    notarize(image, apple)
  }

  // Check what was made: the image is sound, and the app in it is ours, in this version, and its
  // signature holds. What Gatekeeper says about the image itself, as it does when it is opened
  // from the internet: accepted, with a notarization ticket (IDE-204).
  execFileSync('/usr/bin/hdiutil', ['verify', image], { stdio: 'inherit' })
  if (apple?.notary) {
    execFileSync(
      '/usr/sbin/spctl',
      ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', image],
      { stdio: 'inherit' },
    )
  }
  const mountPoint = join(work, 'mount')
  mkdirSync(mountPoint)
  execFileSync('/usr/bin/hdiutil', ['attach', image, '-readonly', '-nobrowse', '-mountpoint', mountPoint], {
    stdio: 'ignore',
  })
  try {
    const app = join(mountPoint, `${bundleName}.app`)
    if (readBundleId(app) !== bundleId) throw new Error('Die App im Installer hat eine andere Kennung.')
    if (builtVersion(app) !== version) throw new Error('Die App im Installer hat eine andere Version.')
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
    // What Gatekeeper on another Mac says: accepted with a notarization ticket.
    if (apple?.notary) {
      execFileSync('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', app], {
        stdio: 'inherit',
      })
    }
  } finally {
    execFileSync('/usr/bin/hdiutil', ['detach', mountPoint, '-force'], { stdio: 'ignore' })
  }

  // What installed apps update from (IDE-188): Squirrel.Mac, which electron-updater drives, wants
  // the app in a zip, not in the image. It is the app of `pnpm build`, signed and notarized there
  // if the environment has a Developer ID, so it gets no signature of its own.
  rmSync(archive, { force: true })
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', builtApp, archive], {
    stdio: 'inherit',
  })
  const unpacked = join(work, 'unzipped')
  mkdirSync(unpacked)
  execFileSync('/usr/bin/ditto', ['-x', '-k', archive, unpacked], { stdio: 'inherit' })
  const unzipped = join(unpacked, `${bundleName}.app`)
  if (readBundleId(unzipped) !== bundleId) throw new Error('Die App im Zip hat eine andere Kennung.')
  if (builtVersion(unzipped) !== version) throw new Error('Die App im Zip hat eine andere Version.')
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', unzipped], { stdio: 'inherit' })
  // Gatekeeper does not assess a zip, but the app that comes out of it: the same question as for
  // the app in the image (IDE-204).
  if (apple?.notary) {
    execFileSync('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', unzipped], {
      stdio: 'inherit',
    })
  }
  const feed = writeUpdateFeed(archive, { version, platform: 'darwin', arch: buildArch })
  console.log(`\nUpdate: ${archive}\nUpdate feed: ${feed}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}

console.log(`\nInstaller: ${image}`)
