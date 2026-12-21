// Checks node-pty in the packaged app, where a mistake would only show once a terminal opens.
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildPlatform, checkoutElectron, nodeEnvironment, resourcesOf } from './app-bundle.mts'
import { nativeFiles } from './node-pty.mts'

/** Where the packaged node-pty has its files that cannot be inside of app.asar. */
export const unpackedNodePty = (bundle: string): string =>
  join(resourcesOf(bundle), 'app.asar.unpacked/node_modules/node-pty')

const codesign = (args: string[]): void => {
  execFileSync('/usr/bin/codesign', args, { stdio: 'inherit' })
}

/** Signs the loose binaries one by one: `codesign --deep` need not reach into Resources. Mac only. */
export function signNodePty(bundle: string): void {
  for (const file of nativeFiles) {
    codesign(['--force', '--sign', '-', join(unpackedNodePty(bundle), file)])
  }
}

/**
 * Throws if anything but node-pty's native files lies outside of the archive: the integrity fuse
 * does not cover it, so code that the main process loads could be changed there (IDE-140).
 */
export function verifyOnlyNativeUnpacked(bundle: string): void {
  const unpacked = join(resourcesOf(bundle), 'app.asar.unpacked')
  const allowed = new Set(nativeFiles.map((file) => join(unpackedNodePty(bundle), file)))
  const others = readdirSync(unpacked, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !allowed.has(path))
  if (others.length > 0) throw new Error(`Not sealed in app.asar: ${others.join(', ')}`)
}

/** Throws unless the native files are in place, alone, and a shell starts through them. */
export function verifyPackagedPty(bundle: string): void {
  verifyOnlyNativeUnpacked(bundle)
  for (const file of nativeFiles) {
    const path = join(unpackedNodePty(bundle), file)
    if (buildPlatform === 'darwin') codesign(['--verify', '--strict', path])
    else statSync(path)
    if (file.endsWith('spawn-helper') && (statSync(path).mode & 0o111) !== 0o111) {
      throw new Error(`${path} is not executable`)
    }
  }
  // The Electron of this checkout, which is the same version, stands in for the packaged app
  // (whose fuse `RunAsNode` is off). It reads the asar archive like the app does.
  execFileSync(checkoutElectron(), [resolve(import.meta.dirname, 'check-packaged-pty.mts'), resourcesOf(bundle)], {
    stdio: 'inherit',
    timeout: 30_000,
    env: nodeEnvironment(),
  })
}
