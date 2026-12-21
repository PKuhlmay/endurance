import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyNodePty, makeSpawnHelperExecutable, nativeFiles } from '../../scripts/node-pty.mts'
import { unpackedNodePty, verifyOnlyNativeUnpacked } from '../../scripts/packaged-pty.mts'
import { onMac, onWindows } from './mac-only'

let box: string
beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'endurance-node-pty-'))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

function write(folder: string, file: string): void {
  const path = join(folder, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, file, { mode: 0o644 })
}

const mode = (path: string): number => (existsSync(path) ? statSync(path).mode & 0o777 : 0)

const filesIn = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
        .sort()
    : []

describe('node-pty', () => {
  it.skipIf(onWindows)('gets an executable spawn-helper, which its published files lack (not on Windows: no permission bits)', () => {
    write(box, 'prebuilds/darwin-arm64/spawn-helper')
    write(box, 'prebuilds/darwin-x64/spawn-helper')

    makeSpawnHelperExecutable(box)

    expect(mode(join(box, 'prebuilds/darwin-arm64/spawn-helper'))).toBe(0o755)
    expect(mode(join(box, 'prebuilds/darwin-x64/spawn-helper'))).toBe(0o755)
  })

  it.skipIf(onWindows)('has an executable spawn-helper in this checkout, after pnpm install (not on Windows: no spawn-helper, no permission bits)', () => {
    const helper = resolve(
      __dirname,
      '../../node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper',
    )

    expect(mode(helper) & 0o111).toBe(0o111)
  })

  // Linux has no prebuild; what is packaged there is checked by the build itself (packaged-pty.mts).
  it.skipIf(!onMac)('is packaged with only what runs on this Mac (macOS prebuild)', () => {
    const source = join(box, 'source')
    for (const file of [
      'package.json',
      'LICENSE',
      'README.md',
      'binding.gyp',
      'lib/index.js',
      'lib/index.js.map',
      'lib/unixTerminal.js',
      'lib/unixTerminal.test.js',
      'lib/shared/conout.js',
      'prebuilds/darwin-arm64/pty.node',
      'prebuilds/darwin-arm64/spawn-helper',
      'prebuilds/darwin-x64/pty.node',
      'prebuilds/win32-x64/conpty.node',
      'src/unix/pty.cc',
      'deps/winpty/README.md',
    ]) {
      write(source, file)
    }
    const target = join(box, 'app/node_modules/node-pty')

    copyNodePty(source, target)

    expect(filesIn(target)).toEqual([
      'LICENSE',
      'lib/index.js',
      'lib/shared/conout.js',
      'lib/unixTerminal.js',
      'package.json',
      'prebuilds/darwin-arm64/pty.node',
      'prebuilds/darwin-arm64/spawn-helper',
    ])
    expect(mode(join(target, 'prebuilds/darwin-arm64/spawn-helper'))).toBe(0o755)
  })

  it('is packaged for Windows with the ConPTY and winpty files, without the debug symbols', () => {
    const source = join(box, 'source')
    for (const file of [
      'package.json',
      'LICENSE',
      'lib/index.js',
      'prebuilds/darwin-arm64/pty.node',
      'prebuilds/darwin-arm64/spawn-helper',
      'prebuilds/win32-x64/pty.node',
      'prebuilds/win32-x64/pty.pdb',
      'prebuilds/win32-x64/conpty.node',
      'prebuilds/win32-x64/conpty_console_list.node',
      'prebuilds/win32-x64/winpty-agent.exe',
      'prebuilds/win32-x64/winpty.dll',
      'prebuilds/win32-x64/conpty/conpty.dll',
      'prebuilds/win32-x64/conpty/OpenConsole.exe',
    ]) {
      write(source, file)
    }
    const target = join(box, 'app/node_modules/node-pty')

    copyNodePty(source, target, 'win32', 'x64')

    expect(filesIn(target).map((file) => file.replaceAll('\\', '/'))).toEqual([
      'LICENSE',
      'lib/index.js',
      'package.json',
      'prebuilds/win32-x64/conpty.node',
      'prebuilds/win32-x64/conpty/OpenConsole.exe',
      'prebuilds/win32-x64/conpty/conpty.dll',
      'prebuilds/win32-x64/conpty_console_list.node',
      'prebuilds/win32-x64/pty.node',
      'prebuilds/win32-x64/winpty-agent.exe',
      'prebuilds/win32-x64/winpty.dll',
    ])
  })

  it('leaves only its native files outside of the sealed archive (IDE-140)', () => {
    for (const file of nativeFiles) write(unpackedNodePty(box), file)
    expect(() => verifyOnlyNativeUnpacked(box)).not.toThrow()

    write(unpackedNodePty(box), 'lib/index.js')
    expect(() => verifyOnlyNativeUnpacked(box)).toThrow(/index\.js/)
  })

  it('refuses to package a node-pty without its native files', () => {
    const source = join(box, 'source')
    write(source, 'package.json')
    write(source, 'LICENSE')
    write(source, 'lib/index.js')

    expect(() => copyNodePty(source, join(box, 'target'))).toThrow(/pty\.node/)
  })
})
