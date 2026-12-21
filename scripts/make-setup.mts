// `pnpm release` on Windows: after `pnpm build`, puts the app folder into an installer (NSIS).
// It installs for the current user in one step, without administrator rights and without a choice
// of folder, and leaves the data folder alone when the app is updated or removed. Like
// make-appimage.mts, electron-builder only does this last step (`prepackaged`). The installer is
// not signed yet, so Windows warns before it runs (IDE-121) and an installed app does not update
// itself (src/main/update/rules.ts).
import { build, Arch, Platform } from 'electron-builder'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildArch, builtApp, bundleId, bundleName, outputFolder } from './app-bundle.mts'
import { createIco } from './icon.mts'
import { releaseAssetName } from './release-assets.mts'
import { writeUpdateFeed } from './update-feed.mts'

const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  version: string
}

const file = releaseAssetName({
  version,
  platform: 'win32',
  arch: buildArch,
  kind: 'setup',
  extension: 'exe',
})
const iconFolder = mkdtempSync(join(tmpdir(), 'endurance-icon-'))
const icon = join(iconFolder, 'icon.ico')
createIco(join(root, 'resources', 'icon.svg'), icon)

try {
  await build({
    targets: Platform.WINDOWS.createTarget('nsis', buildArch === 'arm64' ? Arch.arm64 : Arch.x64),
    prepackaged: builtApp,
    publish: 'never',
    config: {
      appId: bundleId,
      productName: bundleName,
      directories: { output: outputFolder },
      artifactName: file,
      win: { icon },
      nsis: {
        // One click, for the current user. With `oneClick: false` and `perMachine: false`
        // electron-builder shows a page "for me / for all users", and "all users" asks for
        // administrator rights (IDE-201).
        oneClick: true,
        perMachine: false,
        deleteAppDataOnUninstall: false,
        // The installer speaks the two languages of the app and chooses by the language of
        // Windows (IDE-176). Without the list electron-builder bundles every language it has, so
        // the installer could open in one that the app itself does not know. Spelled out, it is
        // the same two as the app; English comes first, as the fallback.
        multiLanguageInstaller: true,
        installerLanguages: ['en_US', 'de_DE'],
      },
    },
  })
} finally {
  rmSync(iconFolder, { recursive: true, force: true })
}
// electron-builder writes no feed when it does not publish; installed apps update from this one.
const feed = writeUpdateFeed(join(outputFolder, file), { version, platform: 'win32', arch: buildArch })
console.log(`\nInstaller: ${join(outputFolder, file)}\nUpdate feed: ${feed}`)
