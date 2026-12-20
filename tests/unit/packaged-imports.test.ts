import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { externalImports } from '../../scripts/packaged-imports.mts'

describe('which packages the built main process and preload import (IDE-200)', () => {
  it('finds a package by require, import and dynamic import', () => {
    const source = `
      let a = require("node-pty");
      import b from 'electron-updater';
      export * from "some-package";
      const c = await import("lazy-package");
    `
    expect(externalImports(source)).toEqual(['electron-updater', 'lazy-package', 'node-pty', 'some-package'])
  })

  it('keeps the subpath and the scope of a package', () => {
    expect(externalImports('require("@scope/name/sub/file.js"); require("pkg/lib")')).toEqual([
      '@scope/name/sub/file.js',
      'pkg/lib',
    ])
  })

  it('leaves out what is not in node_modules: Node itself, Electron and our own files', () => {
    const source = `
      require("electron"); require("node:fs"); require("fs"); require("fs/promises");
      require("./other.js"); require("../shared/x"); require("/abs/path");
    `
    expect(externalImports(source)).toEqual([])
  })

  it('lists a package once', () => {
    expect(externalImports('require("a"); require("a"); require("b")')).toEqual(['a', 'b'])
  })
})

// The check that runs inside of the packaged app is a script of its own; here it is run by Node
// against a folder that looks like the Resources folder, with `app.asar` as a plain folder.
describe('the check of the packaged imports (IDE-200)', () => {
  let resources = ''
  beforeEach(() => {
    resources = mkdtempSync(join(tmpdir(), 'endurance-imports-'))
    mkdirSync(join(resources, 'app.asar', 'out', 'main'), { recursive: true })
    mkdirSync(join(resources, 'app.asar', 'out', 'preload'), { recursive: true })
    writeFileSync(join(resources, 'app.asar', 'package.json'), '{"name":"app"}')
  })
  afterEach(() => rmSync(resources, { recursive: true, force: true }))

  const run = (): { status: number | null; output: string } => {
    const result = spawnSync(
      process.execPath,
      [resolve(import.meta.dirname, '../../scripts/check-packaged-imports.mts'), resources],
      { encoding: 'utf8' },
    )
    return { status: result.status, output: result.stdout + result.stderr }
  }

  it('fails and names a package that did not make it into the app', () => {
    writeFileSync(join(resources, 'app.asar', 'out', 'main', 'index.js'), 'require("missing-package")')
    const { status, output } = run()
    expect(output).toMatch(/missing-package/)
    expect(status).toBe(1)
  })

  it('names a package that only the preload script needs', () => {
    writeFileSync(join(resources, 'app.asar', 'out', 'main', 'index.js'), '')
    writeFileSync(join(resources, 'app.asar', 'out', 'preload', 'index.js'), 'require("only-preload")')
    expect(run().output).toMatch(/only-preload/)
  })

  it('passes when every package is in the app', () => {
    const folder = join(resources, 'app.asar', 'node_modules', 'present-package')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'package.json'), '{"name":"present-package","main":"index.js"}')
    writeFileSync(join(folder, 'index.js'), '')
    writeFileSync(join(resources, 'app.asar', 'out', 'main', 'index.js'), 'require("present-package")')
    const { status, output } = run()
    expect(output).toMatch(/1 package/)
    expect(status).toBe(0)
  })
})
