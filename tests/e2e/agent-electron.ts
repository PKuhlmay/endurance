import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve, sep } from 'node:path'

const cache = resolve(__dirname, '../../node_modules/.cache/endurance-e2e')

/**
 * The Electron that tests start: a copy of the installed one, marked as an agent app
 * (`LSUIElement`). macOS reads that before the first line of the app runs, so a test run has no
 * Dock icon even while it starts, which the app itself cannot prevent. The installed Electron
 * stays as it is. The bundle's signature does not cover its Info.plist.
 */
export function agentElectron(): string {
  // Outside of Electron, the package exports the path of its executable.
  const load = createRequire(__filename)
  const executable = load('electron') as unknown as string
  // Only a Mac has a Dock to stay out of; elsewhere the installed Electron is started as it is.
  if (process.platform !== 'darwin') return executable
  const { version } = load('electron/package.json') as { version: string }
  const marker = `Electron.app${sep}`
  const bundle = executable.slice(0, executable.indexOf(marker) + marker.length - 1)
  const folder = join(cache, `electron-${version}`)
  const copy = join(folder, 'Electron.app')

  if (!existsSync(copy)) {
    mkdirSync(folder, { recursive: true })
    // Prepared elsewhere and moved into place, so that a broken copy is never used.
    const staging = mkdtempSync(join(folder, 'staging-'))
    try {
      const prepared = join(staging, 'Electron.app')
      // -c clones the files (APFS), which costs neither time nor space.
      execFileSync('cp', ['-Rc', bundle, prepared])
      execFileSync('plutil', [
        '-replace',
        'LSUIElement',
        '-bool',
        'true',
        join(prepared, 'Contents', 'Info.plist'),
      ])
      renameSync(prepared, copy)
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
  }
  return join(copy, executable.slice(bundle.length + 1))
}
