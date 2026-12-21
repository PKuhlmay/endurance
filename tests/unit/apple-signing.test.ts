import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findCode, holdsEntitlements, isMachO, signingOrder } from '../../scripts/apple-signing.mts'

const machO64 = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01])
const fat = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x02])
const javaClass = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x41])

describe('which files of a bundle are code that has to be signed (IDE-141)', () => {
  it('knows Mach-O files, thin and fat', () => {
    expect(isMachO(machO64)).toBe(true)
    expect(isMachO(Buffer.from([0xfe, 0xed, 0xfa, 0xcf, 0, 0, 0, 0]))).toBe(true)
    expect(isMachO(fat)).toBe(true)
  })

  it('does not take text, images or a Java class for code', () => {
    expect(isMachO(Buffer.from('#!/bin/sh\n'))).toBe(false)
    expect(isMachO(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(false)
    expect(isMachO(javaClass)).toBe(false)
    expect(isMachO(Buffer.alloc(0))).toBe(false)
  })
})

describe('the order the parts of a bundle are signed in (IDE-141)', () => {
  it('signs what is inside before what holds it', () => {
    // The depth is counted by the separator of the system the script runs on (a Mac): spell the
    // paths with it, so that the test holds on Windows as well.
    const spelled = (path: string): string => path.split('/').join(sep)
    const order = signingOrder(
      [
        '/A.app',
        '/A.app/Contents/Frameworks/F.framework',
        '/A.app/Contents/Frameworks/F.framework/Versions/A/F',
        '/A.app/Contents/Frameworks/F.framework/Versions/A/Libraries/libx.dylib',
      ].map(spelled),
    )
    expect(order).toEqual(
      [
        '/A.app/Contents/Frameworks/F.framework/Versions/A/Libraries/libx.dylib',
        '/A.app/Contents/Frameworks/F.framework/Versions/A/F',
        '/A.app/Contents/Frameworks/F.framework',
        '/A.app',
      ].map(spelled),
    )
  })

  it('signs the main executable of a bundle after the helpers beside it, which it seals', () => {
    const main = '/A.app/Contents/MacOS/A'
    const helper = '/A.app/Contents/Helpers/tool'
    expect(signingOrder([main, helper])).toEqual([helper, main])
  })
})

describe('which parts of a bundle get the entitlements (IDE-140)', () => {
  it('gives them to the apps that run V8: the app and the helper apps', () => {
    expect(holdsEntitlements('/A.app')).toBe(true)
    expect(holdsEntitlements('/A.app/Contents/MacOS/A')).toBe(true)
    expect(holdsEntitlements('/A.app/Contents/Frameworks/A Helper (Renderer).app')).toBe(true)
    expect(holdsEntitlements('/A.app/Contents/Frameworks/A Helper (Renderer).app/Contents/MacOS/A Helper (Renderer)')).toBe(
      true,
    )
  })

  it('gives none to what runs no V8: frameworks, libraries, node-pty and the other helpers', () => {
    const resources = '/A.app/Contents/Resources'
    expect(holdsEntitlements('/A.app/Contents/Frameworks/Electron Framework.framework')).toBe(false)
    expect(holdsEntitlements('/A.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework')).toBe(false)
    expect(holdsEntitlements('/A.app/Contents/Frameworks/Electron Framework.framework/Libraries/libffmpeg.dylib')).toBe(false)
    expect(holdsEntitlements('/A.app/Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt')).toBe(false)
    expect(holdsEntitlements(`${resources}/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper`)).toBe(false)
    expect(holdsEntitlements(`${resources}/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/pty.node`)).toBe(false)
  })
})

describe('finding the code in a bundle (IDE-141)', () => {
  let bundle = ''
  beforeEach(() => {
    bundle = mkdtempSync(join(tmpdir(), 'endurance-sign-'))
  })
  afterEach(() => rmSync(bundle, { recursive: true, force: true }))

  it('lists Mach-O files, frameworks and apps, and leaves resources and links alone', () => {
    const contents = join(bundle, 'Endurance.app', 'Contents')
    const framework = join(contents, 'Frameworks', 'Lib.framework')
    mkdirSync(join(contents, 'MacOS'), { recursive: true })
    mkdirSync(join(framework, 'Versions', 'A'), { recursive: true })
    mkdirSync(join(contents, 'Resources'), { recursive: true })
    writeFileSync(join(contents, 'MacOS', 'Endurance'), machO64)
    writeFileSync(join(framework, 'Versions', 'A', 'Lib'), machO64)
    symlinkSync('A', join(framework, 'Versions', 'Current'))
    symlinkSync('Versions/Current/Lib', join(framework, 'Lib'))
    writeFileSync(join(contents, 'Resources', 'app.asar'), 'not code')
    writeFileSync(join(contents, 'Resources', 'tool.sh'), '#!/bin/sh\n')
    writeFileSync(join(contents, 'Resources', 'addon.node'), machO64)

    const found = findCode(join(bundle, 'Endurance.app')).map((path) =>
      path.slice(bundle.length + 1).split(sep).join('/'),
    )
    expect(found.sort()).toEqual(
      [
        'Endurance.app/Contents/Frameworks/Lib.framework',
        'Endurance.app/Contents/Frameworks/Lib.framework/Versions/A/Lib',
        'Endurance.app/Contents/MacOS/Endurance',
        'Endurance.app/Contents/Resources/addon.node',
      ].sort(),
    )
  })
})
