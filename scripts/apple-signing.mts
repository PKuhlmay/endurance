// Developer ID signing and notarizing of the built app and its disk image. Only runs when
// `APPLE_SIGNING_IDENTITY` is set (apple-settings.mts); a build without it is signed ad hoc.
import { sign } from '@electron/osx-sign'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AppleSettings } from './apple-settings.mts'

const entitlements = resolve(import.meta.dirname, '../resources/entitlements.mac.plist')

/**
 * Signs every executable in the bundle, inside out, with the hardened runtime, the Electron
 * entitlements and a secure timestamp. Must come last: a later change breaks the signature.
 */
export async function signBundle(bundle: string, { identity }: AppleSettings): Promise<void> {
  await sign({
    app: bundle,
    platform: 'darwin',
    identity,
    identityValidation: true,
    optionsForFile: () => ({ entitlements, hardenedRuntime: true }),
  })
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', bundle], {
    stdio: 'inherit',
  })
}

/** Signs a disk image; the system checks it when it is opened. */
export function signImage(image: string, { identity }: AppleSettings): void {
  execFileSync('/usr/bin/codesign', ['--force', '--sign', identity, '--timestamp', image], {
    stdio: 'inherit',
  })
}

/** Sends a .zip, .dmg or .pkg to Apple and waits; throws with Apple's log unless it is accepted. */
function submit(file: string, notary: NonNullable<AppleSettings['notary']>): void {
  const credentials = ['--key', notary.keyPath, '--key-id', notary.keyId, '--issuer', notary.issuer]
  const output = execFileSync(
    '/usr/bin/xcrun',
    ['notarytool', 'submit', file, ...credentials, '--wait', '--output-format', 'json'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  )
  const { id, status } = JSON.parse(output) as { id: string; status: string }
  if (status === 'Accepted') return
  const log = execFileSync('/usr/bin/xcrun', ['notarytool', 'log', id, ...credentials], {
    encoding: 'utf8',
  })
  throw new Error(`Apple did not accept ${file} (${status}):\n${log}`)
}

/** Notarizes and staples the ticket to an app (sent as a zip) or a disk image. */
export function notarize(path: string, { notary }: AppleSettings): void {
  if (!notary) return
  if (path.endsWith('.app')) {
    const work = mkdtempSync(join(tmpdir(), 'endurance-notarize-'))
    try {
      const zip = join(work, 'app.zip')
      execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', path, zip])
      submit(zip, notary)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  } else {
    submit(path, notary)
  }
  execFileSync('/usr/bin/xcrun', ['stapler', 'staple', path], { stdio: 'inherit' })
  execFileSync('/usr/bin/xcrun', ['stapler', 'validate', path], { stdio: 'inherit' })
}
