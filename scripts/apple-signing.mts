// Developer ID signing and notarizing of the built app and its disk image, with Apple's own tools
// (`codesign`, `notarytool`, `stapler`) and nothing from node_modules: the signing job of the
// release runs these scripts without installing the dependency tree (IDE-141). Only runs when
// `APPLE_SIGNING_IDENTITY` is set (apple-settings.mts); a build without it is signed ad hoc.
import { execFileSync } from 'node:child_process'
import { closeSync, lstatSync, mkdtempSync, openSync, readdirSync, readSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import type { AppleSettings } from './apple-settings.mts'

const entitlements = resolve(import.meta.dirname, '../resources/entitlements.mac.plist')

/** The first bytes of a file are the magic number of a Mach-O file: thin, fat or 64-bit fat. */
export function isMachO(head: Buffer): boolean {
  if (head.length < 8) return false
  const magic = head.readUInt32BE(0)
  // 32-bit and 64-bit, in either byte order.
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(magic)) return true
  // A universal file starts with the same bytes as a Java class; the next number is the count of
  // architectures there and the version of the class here, which is far above any count.
  if (magic === 0xcafebabe || magic === 0xcafebabf) return head.readUInt32BE(4) < 20
  return false
}

function startOf(file: string): Buffer {
  const head = Buffer.alloc(8)
  const handle = openSync(file, 'r')
  try {
    const read = readSync(handle, head, 0, 8, 0)
    return head.subarray(0, read)
  } finally {
    closeSync(handle)
  }
}

/**
 * Everything below `folder` that codesign has to sign by itself: Mach-O files, and the `.app`
 * and `.framework` folders that seal them. Links are not followed: a framework's `Versions`
 * folder is reached once, by its real name.
 */
export function findCode(folder: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    const stat = lstatSync(path)
    if (stat.isFile()) {
      if (isMachO(startOf(path))) found.push(path)
    } else if (stat.isDirectory()) {
      found.push(...findCode(path))
      if (['.app', '.framework'].includes(extname(path))) found.push(path)
    }
  }
  return found
}

/** Whether the file is the executable of an app bundle: signing it seals the whole bundle. */
const isMainExecutable = (path: string): boolean => /\.app\/Contents\/MacOS\/[^/]+$/.test(path)

/**
 * Whether `resources/entitlements.mac.plist` goes on this path (IDE-140). Only the apps (Endurance
 * and Electron's helper apps) run V8 and need what the hardened runtime has to allow it; a
 * framework, a helper such as node-pty's `spawn-helper`, a `.node` file or a library gets none.
 */
export const holdsEntitlements = (path: string): boolean => path.endsWith('.app') || isMainExecutable(path)

/**
 * Inside out: the deeper a path, the earlier it is signed, because a seal needs everything below
 * it signed already. At the same depth the executable of a bundle comes after the helpers
 * beside it (`Contents/Helpers/`), since signing it seals the bundle.
 */
export function signingOrder(paths: string[]): string[] {
  const rank = (path: string): number => path.split(sep).length * 2 + (isMainExecutable(path) ? 0 : 1)
  return [...paths].sort((a, b) => rank(b) - rank(a))
}

/**
 * Signs every executable in the bundle, inside out, with the hardened runtime and a secure
 * timestamp, and the Electron entitlements on the apps only (`holdsEntitlements`), then the bundle
 * itself. Must come last: a later change
 * breaks the signature. `keychain` names the keychain with the certificate, if it is not in the
 * search list.
 */
export function signBundle(bundle: string, { identity }: AppleSettings, keychain?: string): void {
  for (const path of [...signingOrder(findCode(bundle)), bundle]) {
    execFileSync(
      '/usr/bin/codesign',
      [
        '--force',
        '--sign', identity,
        '--timestamp',
        '--options', 'runtime',
        ...(holdsEntitlements(path) ? ['--entitlements', entitlements] : []),
        ...(keychain ? ['--keychain', keychain] : []),
        path,
      ],
      { stdio: 'inherit' },
    )
  }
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
  // A wait without an end would hold the job, and the keychain with the certificate, for hours.
  const output = execFileSync(
    '/usr/bin/xcrun',
    ['notarytool', 'submit', file, ...credentials, '--wait', '--timeout', '30m', '--output-format', 'json'],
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
