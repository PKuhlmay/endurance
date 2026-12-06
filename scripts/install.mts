// Puts the built app in place. It deletes an app, so everything it is not sure about is refused.
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdtempSync, renameSync, rmSync, type Stats } from 'node:fs'
import { dirname, join } from 'node:path'
import { bundleId, bundleName, earlierBundleIds, readBundleId } from './app-bundle.mts'

/** Our identifier now, or the one of earlier builds. */
const isOurIdentifier = (identifier: string | null): boolean =>
  identifier === bundleId || (identifier !== null && earlierBundleIds.includes(identifier))

export interface InstallOptions {
  /** The built app. */
  source: string
  /** Where it goes, for example /Applications/Endurance.app. */
  target: string
  /** The paths of the executables of all running processes. */
  runningExecutables: () => string[]
  /** Copies a bundle to a path that does not exist yet. */
  copy?: (from: string, to: string) => void
}

/** ditto keeps the symlinks, permissions and signatures of a bundle. */
const ditto = (from: string, to: string): void => {
  execFileSync('/usr/bin/ditto', [from, to])
}

/** What is at a path, without following a link, or null if there is nothing. */
function entryAt(path: string): Stats | null {
  return lstatSync(path, { throwIfNoEntry: false }) ?? null
}

/** Only nothing, or a real folder that is an app with our identifier, may be replaced. */
function assertReplaceable(target: string): void {
  const entry = entryAt(target)
  if (!entry) return
  if (!entry.isDirectory()) {
    throw new Error(`${target} ist kein Programmordner und wird nicht ersetzt.`)
  }
  const identifier = readBundleId(target)
  if (isOurIdentifier(identifier)) return
  throw new Error(
    identifier === null
      ? `${target} hat keine lesbare Bundle-Kennung und wird nicht ersetzt.`
      : `${target} ist eine andere App (Bundle-Kennung ${identifier}) und wird nicht ersetzt.`,
  )
}

/** Whether a process is the main process of our app, wherever it was started from. */
function isOurApp(executable: string, target: string): boolean {
  const inBundle = `/Contents/MacOS/${bundleName}`
  if (!executable.endsWith(inBundle)) return false
  const bundle = executable.slice(0, -inBundle.length)
  if (bundle === target) return true
  // Without an identifier to read (the bundle was moved or deleted), assume it is ours.
  const identifier = readBundleId(bundle)
  return identifier === null || isOurIdentifier(identifier)
}

function assertNotRunning(target: string, executables: string[]): void {
  if (executables.some((executable) => isOurApp(executable, target))) {
    throw new Error(`${bundleName} läuft noch. Bitte zuerst beenden (⌘Q).`)
  }
}

export function installApp({
  source,
  target,
  runningExecutables,
  copy = ditto,
}: InstallOptions): void {
  if (readBundleId(source) !== bundleId) {
    throw new Error(`Unter ${source} liegt kein Build dieser App. Zuerst „pnpm build“ ausführen.`)
  }
  const check = (): void => {
    assertReplaceable(target)
    assertNotRunning(target, runningExecutables())
  }
  check()

  // A folder of our own next to the target, so that moving stays on one volume. Nothing outside
  // of it is ever deleted.
  const staging = mkdtempSync(join(dirname(target), '.endurance-install-'))
  let keepStaging = false
  try {
    const prepared = join(staging, 'new.app')
    copy(source, prepared)
    // Again: copying takes a while.
    check()
    const previous = join(staging, 'previous.app')
    const replaces = entryAt(target) !== null
    if (replaces) renameSync(target, previous)
    try {
      renameSync(prepared, target)
    } catch (error) {
      if (replaces) {
        // If even moving back fails, the old app must survive in the staging folder.
        keepStaging = true
        renameSync(previous, target)
        keepStaging = false
      }
      throw error
    }
  } finally {
    if (!keepStaging) rmSync(staging, { recursive: true, force: true })
  }
}
