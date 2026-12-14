// `pnpm release` on Linux: after `pnpm build`, packs the app folder into one file that runs on
// most distributions without installing, the AppImage. The folder is what package-app.mts made;
// electron-builder only does this last step (`prepackaged`), the app is not built a second time.
import { build, Arch, Platform } from 'electron-builder'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildArch, builtApp, bundleId, bundleName, outputFolder } from './app-bundle.mts'
import { createPng } from './icon.mts'
import { releaseAssetName } from './release-assets.mts'
import { writeUpdateFeed } from './update-feed.mts'

const root = resolve(import.meta.dirname, '..')
const { version, description } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  version: string
  description?: string
}

const file = releaseAssetName({ version, platform: 'linux', arch: buildArch, extension: 'AppImage' })
const iconFolder = mkdtempSync(join(tmpdir(), 'endurance-icon-'))
const icon = join(iconFolder, 'icon.png')
createPng(join(root, 'resources', 'icon.svg'), icon, 512)

try {
  await build({
    targets: Platform.LINUX.createTarget('AppImage', buildArch === 'arm64' ? Arch.arm64 : Arch.x64),
    prepackaged: builtApp,
    publish: 'never',
    config: {
      appId: bundleId,
      productName: bundleName,
      directories: { output: outputFolder },
      // The name is given in full: the same scheme as for every file of a release.
      artifactName: file,
      linux: {
        category: 'Development',
        executableName: bundleName,
        icon,
        synopsis: description ?? 'A lean IDE: projects as tabs, an editor, Claude Code, a terminal and git',
      },
    },
  })
} finally {
  rmSync(iconFolder, { recursive: true, force: true })
}
// electron-builder writes no feed when it does not publish; installed apps update from this one.
const feed = writeUpdateFeed(join(outputFolder, file), { version, platform: 'linux', arch: buildArch })
console.log(`\nInstaller: ${join(outputFolder, file)}\nUpdate feed: ${feed}`)
