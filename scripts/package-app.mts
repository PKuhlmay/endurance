// The second half of `pnpm build`: turns out/ into dist/…/Endurance.app on a Mac, or into the
// folder dist/Endurance-linux-x64 or dist/Endurance-win32-x64. On a Mac it is signed ad hoc, for this Mac only, unless
// the environment names a Developer ID (apple-signing.mts). No updates.
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses'
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  buildArch,
  buildPlatform,
  builtApp,
  bundleId,
  bundleName,
  executableOf,
  outputFolder,
  packagerFolder,
  resourcesOf,
} from './app-bundle.mts'
import { appleSettings } from './apple-settings.mts'
import { notarize, signBundle } from './apple-signing.mts'
import { requireCleanTree } from './clean-tree.mts'
import { createIco, createIcns, createPng } from './icon.mts'
import {
  copyLanguageServers,
  copyPackages,
  languageServerModules,
  verifyPackagedLanguageServers,
} from './language-servers.mts'
import { copyNodePty, unpackedPattern } from './node-pty.mts'
import { verifyPackagedImports } from './packaged-imports.mts'
import { signNodePty, verifyPackagedPty } from './packaged-pty.mts'
import { updaterPackages, verifyPackagedUpdater, writeUpdateConfig } from './updater-package.mts'

interface Manifest {
  name: string
  productName: string
  version: string
  main: string
  author: string
  description: string
  repository: { url: string }
  dependencies: Record<string, string>
  devDependencies: { electron: string }
}

const root = resolve(import.meta.dirname, '..')
// Signed with a Developer ID only from a commit, before the long part starts (IDE-204).
if (buildPlatform === 'darwin' && appleSettings(process.env)) requireCleanTree(root, process.env)
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Manifest
const workFolder = join(outputFolder, 'work')
rmSync(workFolder, { recursive: true, force: true })

// All that goes into `app.asar`: the built files, what Electron reads from package.json, node-pty
// and electron-updater. Vite has bundled every other npm package the code uses. node-pty is
// native code and stays a package, and electron-updater is left external by electron-vite: a new
// one that main or preload import has to be added here as well; `verifyPackagedImports` fails the
// build when one is missing. The language servers are no part of the archive, they are copied
// next to it after the packager (see below).
const appFolder = join(workFolder, 'app')
mkdirSync(appFolder, { recursive: true })
cpSync(join(root, 'out'), join(appFolder, 'out'), { recursive: true })
const { name, productName, version, main } = manifest
const nodePty = realpathSync(join(root, 'node_modules', 'node-pty'))
copyNodePty(nodePty, join(appFolder, 'node_modules', 'node-pty'))
copyPackages(root, join(appFolder, 'node_modules'), updaterPackages)
const dependencies = Object.fromEntries(
  ['node-pty', ...updaterPackages].map((each) => [
    each,
    manifest.dependencies[each] ?? '',
  ]),
)
writeFileSync(
  join(appFolder, 'package.json'),
  // `productName` names the data folder, not the bundle (see src/main/user-data.ts).
  JSON.stringify({ name, productName, version, main, dependencies }, null, 2),
)

// A Mac wants .icns, Windows .ico, Linux a PNG of at least 512 pixels.
const mac = buildPlatform === 'darwin'
const windows = buildPlatform === 'win32'
const svg = join(root, 'resources', 'icon.svg')
const icon = join(workFolder, `${bundleName}.${mac ? 'icns' : windows ? 'ico' : 'png'}`)
if (mac) createIcns(svg, icon, workFolder)
else if (windows) createIco(svg, icon)
else createPng(svg, icon, 512)

// Packager warns that there is no ".icon" next to it: the newer Icon Composer format, not used.
await packager({
  dir: appFolder,
  out: outputFolder,
  name: bundleName,
  appBundleId: bundleId,
  appVersion: version,
  appCategoryType: 'public.app-category.developer-tools',
  // What Windows shows in the properties of Endurance.exe and in the task manager; ignored on
  // the other systems (IDE-204).
  win32metadata: {
    CompanyName: manifest.author,
    FileDescription: manifest.description,
    ProductName: bundleName,
  },
  // The questions macOS asks when a program in a terminal of the app wants to use the microphone,
  // the camera or another app; the matching entitlements are in resources/entitlements.mac.plist.
  extendInfo: {
    NSMicrophoneUsageDescription: 'A program running in a terminal of Endurance wants to use the microphone.',
    NSCameraUsageDescription: 'A program running in a terminal of Endurance wants to use the camera.',
    NSAppleEventsUsageDescription: 'A program running in a terminal of Endurance wants to control another app.',
  },
  electronVersion: manifest.devDependencies.electron,
  platform: buildPlatform as 'darwin' | 'linux' | 'win32',
  arch: buildArch as 'arm64' | 'x64',
  icon,
  // A program cannot be started from inside of the archive: node-pty's native files and its
  // helper. All the JavaScript that the main process loads (the built app, node-pty's own,
  // electron-updater and what it needs) stays inside, where the integrity fuse seals it. The
  // servers run in other processes and sit outside of the archive altogether.
  asar: { unpack: unpackedPattern },
  prune: false,
  overwrite: true,
})

// The licenses that go with a copy of the app: ours, and the ones of Electron and Chromium, which
// the packager leaves next to the bundle instead of in it. The texts of the npm packages are in
// the renderer's `licenses/THIRD-PARTY-NOTICES.txt` (`pnpm notices`).
const licenseFolder = join(resourcesOf(builtApp), 'licenses')
mkdirSync(licenseFolder, { recursive: true })
cpSync(join(root, 'LICENSE'), join(licenseFolder, 'Endurance-LICENSE.txt'))
cpSync(join(packagerFolder, 'LICENSE'), join(licenseFolder, 'Electron-LICENSE.txt'))
cpSync(join(packagerFolder, 'LICENSES.chromium.html'), join(licenseFolder, 'Chromium-LICENSES.html'))

// What electron-updater reads before it downloads (updater-package.mts). Before the signature.
writeUpdateConfig(resourcesOf(builtApp), manifest.repository.url)

// The language servers, next to the archive: they run in utility processes (`main/language`), and
// tsserver turns the archive off for itself. Before the signature, which seals them.
copyLanguageServers(root, languageServerModules(builtApp))

// Switches off what only tools need, so that the installed app cannot be made to run other code
// through its environment, its arguments or changed files. That includes running as Node (IDE-140):
// the language servers run in utility processes, and the tsserver of vtsls in a thread of its
// process, so nothing starts the app binary as a script runner any more. The checks below run
// scripts with the Electron of the checkout instead.
await flipFuses(mac ? builtApp : executableOf(builtApp), {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
})

// After everything that changes the bundle: Apple Silicon starts nothing whose signature does
// not fit. With `APPLE_SIGNING_IDENTITY` the app gets the Developer ID signature (and, with an
// API key too, Apple's notarization); without it, an ad-hoc signature that holds on this Mac only.
const apple = mac ? appleSettings(process.env) : null
if (!mac) {
  // Nothing to sign: the AppImage (make-appimage.mts) and the Windows installer, which stays
  // unsigned for now (make-setup.mts, IDE-121), are made from this folder.
} else if (apple) {
  signBundle(builtApp, apple)
  notarize(builtApp, apple)
} else {
  // node-pty's binaries come first: the bundle's signature seals them.
  signNodePty(builtApp)
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', builtApp], {
    stdio: 'inherit',
  })
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', builtApp], { stdio: 'inherit' })
}
verifyPackagedPty(builtApp)
verifyPackagedLanguageServers(builtApp)
verifyPackagedUpdater(builtApp)
// Every package that the built main process and preload import has to be in the app (IDE-200).
verifyPackagedImports(builtApp)

rmSync(workFolder, { recursive: true })
console.log(`\nFertig: ${builtApp}`)
