import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bundleId, readBundleId } from '../../scripts/app-bundle.mts'
import { installApp, type InstallOptions } from '../../scripts/install.mts'
import { onMac } from './mac-only'

// Real bundles (as far as the installer looks) in a temporary folder, never in /Applications.
describe.skipIf(!onMac)('installing the app (macOS only)', () => {
  let temp: string
  let applications: string
  let source: string
  let target: string

  beforeEach(() => {
    temp = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-install-')))
    applications = join(temp, 'Applications')
    mkdirSync(applications)
    source = createBundle(join(temp, 'dist', 'Endurance.app'), bundleId, 'new build')
    target = join(applications, 'Endurance.app')
  })
  afterEach(() => rmSync(temp, { recursive: true, force: true }))

  function createBundle(path: string, identifier: string, build: string): string {
    mkdirSync(join(path, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(
      join(path, 'Contents', 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identifier}</string></dict></plist>`,
    )
    writeFileSync(join(path, 'Contents', 'MacOS', 'Endurance'), build)
    return path
  }

  const buildAt = (bundle: string): string =>
    readFileSync(join(bundle, 'Contents', 'MacOS', 'Endurance'), 'utf8')

  const install = (options: Partial<InstallOptions> = {}): void =>
    installApp({ source, target, runningExecutables: () => [], ...options })

  it('installs where nothing is, and leaves nothing else behind', () => {
    install()

    expect(readdirSync(applications)).toEqual(['Endurance.app'])
    expect(buildAt(target)).toBe('new build')
    expect(readBundleId(target)).toBe(bundleId)
  })

  it('replaces an app that has the identifier of the builds before the first release', () => {
    createBundle(target, 'local.endurance-ide.app', 'old build')

    install()

    expect(buildAt(target)).toBe('new build')
    expect(readBundleId(target)).toBe(bundleId)
  })

  it('refuses to install while an app with the earlier identifier runs from another place', () => {
    const elsewhere = createBundle(
      join(temp, 'elsewhere', 'Endurance.app'),
      'local.endurance-ide.app',
      'running',
    )

    expect(() =>
      install({ runningExecutables: () => [join(elsewhere, 'Contents', 'MacOS', 'Endurance')] }),
    ).toThrow(/läuft noch/)
  })

  it('replaces an app with our identifier as a whole', () => {
    createBundle(target, bundleId, 'old build')
    writeFileSync(join(target, 'Contents', 'only-in-old'), '')

    install()

    expect(buildAt(target)).toBe('new build')
    expect(existsSync(join(target, 'Contents', 'only-in-old'))).toBe(false)
    expect(readdirSync(applications)).toEqual(['Endurance.app'])
  })

  it('never replaces an app with another identifier', () => {
    createBundle(target, 'com.example.other-endurance', 'somebody else')

    expect(() => install()).toThrow(/com\.example\.other-endurance/)
    expect(buildAt(target)).toBe('somebody else')
    expect(readdirSync(applications)).toEqual(['Endurance.app'])
  })

  it('never replaces a folder without a readable identifier', () => {
    mkdirSync(target)
    writeFileSync(join(target, 'notes.txt'), 'keep me')

    expect(() => install()).toThrow(/Bundle-Kennung/)
    expect(readFileSync(join(target, 'notes.txt'), 'utf8')).toBe('keep me')
  })

  it('never replaces a file', () => {
    writeFileSync(target, 'keep me')

    expect(() => install()).toThrow(/kein Programmordner/)
    expect(readFileSync(target, 'utf8')).toBe('keep me')
  })

  it('never replaces a link, not even one to our app', () => {
    const elsewhere = createBundle(join(temp, 'elsewhere', 'Endurance.app'), bundleId, 'linked')
    symlinkSync(elsewhere, target)

    expect(() => install()).toThrow(/kein Programmordner/)
    expect(lstatSync(target).isSymbolicLink()).toBe(true)
    expect(buildAt(elsewhere)).toBe('linked')
  })

  it('does not replace a link that leads nowhere', () => {
    symlinkSync(join(temp, 'gone'), target)

    expect(() => install()).toThrow(/kein Programmordner/)
    expect(lstatSync(target).isSymbolicLink()).toBe(true)
  })

  it('installs only a build with our identifier', () => {
    createBundle(target, bundleId, 'old build')
    source = createBundle(join(temp, 'wrong', 'Endurance.app'), 'com.example.wrong', 'wrong')

    expect(() => install()).toThrow(/pnpm build/)
    expect(buildAt(target)).toBe('old build')
  })

  it('keeps the installed app when there is no build', () => {
    createBundle(target, bundleId, 'old build')

    expect(() => install({ source: join(temp, 'missing', 'Endurance.app') })).toThrow(/pnpm build/)
    expect(buildAt(target)).toBe('old build')
  })

  it('refuses while the installed app runs', () => {
    createBundle(target, bundleId, 'old build')
    const executable = join(target, 'Contents', 'MacOS', 'Endurance')

    expect(() => install({ runningExecutables: () => ['/bin/zsh', executable] })).toThrow(
      /läuft noch/,
    )
    expect(buildAt(target)).toBe('old build')
  })

  it('refuses while a copy of our app runs from another place', () => {
    createBundle(target, bundleId, 'old build')
    const executable = join(source, 'Contents', 'MacOS', 'Endurance')

    expect(() => install({ runningExecutables: () => [executable] })).toThrow(/läuft noch/)
    expect(buildAt(target)).toBe('old build')
  })

  it('refuses while a running Endurance can no longer be identified', () => {
    const executable = join(temp, 'deleted', 'Endurance.app', 'Contents', 'MacOS', 'Endurance')

    expect(() => install({ runningExecutables: () => [executable] })).toThrow(/läuft noch/)
    expect(existsSync(target)).toBe(false)
  })

  it('is not held up by another app that is called Endurance, or by other processes', () => {
    const other = createBundle(join(temp, 'other', 'Endurance.app'), 'com.example.other', 'x')

    install({
      runningExecutables: () => [
        join(other, 'Contents', 'MacOS', 'Endurance'),
        '/Applications/Other.app/Contents/MacOS/Other',
      ],
    })

    expect(readdirSync(applications)).toEqual(['Endurance.app'])
    expect(buildAt(target)).toBe('new build')
  })

  it('looks again for a running app after the copy, which takes a while', () => {
    createBundle(target, bundleId, 'old build')
    let started = false

    expect(() =>
      install({
        runningExecutables: () => (started ? [join(target, 'Contents/MacOS/Endurance')] : []),
        copy: (from, to) => {
          createBundle(to, readBundleId(from) ?? '', buildAt(from))
          started = true
        },
      }),
    ).toThrow(/läuft noch/)
    expect(buildAt(target)).toBe('old build')
    expect(readdirSync(applications)).toEqual(['Endurance.app'])
  })

  it('keeps the installed app and cleans up when copying fails', () => {
    createBundle(target, bundleId, 'old build')

    expect(() =>
      install({
        copy: (_from, to) => {
          mkdirSync(join(to, 'Contents'), { recursive: true })
          throw new Error('disk full')
        },
      }),
    ).toThrow('disk full')
    expect(buildAt(target)).toBe('old build')
    expect(readdirSync(applications)).toEqual(['Endurance.app'])
  })
})
