import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Project } from '../../src/shared/projects'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import {
  packageManagerFromField,
  packageManagerFromLockfiles,
  scriptProgram,
} from '../../src/main/terminal/programs'
import { packageScriptProgram } from '../../src/main/terminal/scripts'

describe('the package manager named in package.json', () => {
  it('is the name before the version of "packageManager"', () => {
    expect(packageManagerFromField('pnpm@9.15.0')).toBe('pnpm')
    expect(packageManagerFromField('yarn@4.1.0+sha512.abc')).toBe('yarn')
    expect(packageManagerFromField('npm@10.2.0')).toBe('npm')
    expect(packageManagerFromField('bun@1.1.0')).toBe('bun')
    expect(packageManagerFromField('pnpm')).toBe('pnpm')
  })

  it('is nothing for a value that names no known package manager', () => {
    for (const value of ['', 'deno@1', 'pnpmx@1', '@9', '../pnpm@1', 'pnpm --version', 7, null, undefined]) {
      expect(packageManagerFromField(value), String(value)).toBeNull()
    }
  })
})

describe('the package manager that a lockfile names', () => {
  it('is pnpm for pnpm-lock.yaml, yarn for yarn.lock, npm for package-lock.json, bun for bun.lock', () => {
    expect(packageManagerFromLockfiles(['package.json', 'pnpm-lock.yaml'])).toBe('pnpm')
    expect(packageManagerFromLockfiles(['yarn.lock'])).toBe('yarn')
    expect(packageManagerFromLockfiles(['package-lock.json'])).toBe('npm')
    expect(packageManagerFromLockfiles(['npm-shrinkwrap.json'])).toBe('npm')
    expect(packageManagerFromLockfiles(['bun.lock'])).toBe('bun')
    expect(packageManagerFromLockfiles(['bun.lockb'])).toBe('bun')
  })

  it('is nothing without a lockfile', () => {
    expect(packageManagerFromLockfiles([])).toBeNull()
    expect(packageManagerFromLockfiles(['package.json', 'README.md', 'pnpm-workspace.yaml'])).toBeNull()
  })

  it('prefers pnpm, then yarn, then bun, then npm when several are there', () => {
    expect(packageManagerFromLockfiles(['package-lock.json', 'pnpm-lock.yaml'])).toBe('pnpm')
    expect(packageManagerFromLockfiles(['package-lock.json', 'yarn.lock'])).toBe('yarn')
    expect(packageManagerFromLockfiles(['package-lock.json', 'bun.lockb'])).toBe('bun')
    expect(packageManagerFromLockfiles(['yarn.lock', 'bun.lock'])).toBe('yarn')
  })
})

describe('the program of a script', () => {
  it('runs the script by name with the package manager, titled with the script', () => {
    expect(scriptProgram('pnpm', 'dev')).toEqual({ file: 'pnpm', args: ['run', 'dev'], title: 'dev' })
    expect(scriptProgram('npm', 'build')).toEqual({ file: 'npm', args: ['run', 'build'], title: 'build' })
    expect(scriptProgram('yarn', 'test:unit')).toEqual({
      file: 'yarn',
      args: ['run', 'test:unit'],
      title: 'test:unit',
    })
    expect(scriptProgram('bun', 'lint')).toEqual({ file: 'bun', args: ['run', 'lint'], title: 'lint' })
  })
})

// --- With real folders -------------------------------------------------------------------

let box: string
let registry: ProjectRegistry
let project: Project

const put = (path: string, content: string): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}
const pkg = (scripts: unknown, rest: object = {}): string =>
  JSON.stringify({ name: 'weather', scripts, ...rest }, null, 2)

beforeEach(async () => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-scripts-')))
  mkdirSync(join(box, 'weather'))
  mkdirSync(join(box, 'elsewhere'))
  registry = createProjectRegistry()
  project = await registry.open(join(box, 'weather'))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

const program = (path: string, script: string, id = project.id) =>
  packageScriptProgram(registry, id, path, script)

describe('building the program of a script from the file', () => {
  it('uses the folder of the package.json as the working folder', async () => {
    const path = put(join(project.root, 'packages/web/package.json'), pkg({ dev: 'vite' }))

    const built = await program(path, 'dev')

    expect(built.cwd).toBe(join(project.root, 'packages/web'))
    expect(built.title).toBe('dev')
    expect(built.args).toEqual(['run', 'dev'])
  })

  it('chooses the package manager by "packageManager" before any lockfile', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: 'vite' }, { packageManager: 'yarn@4.0.0' }))
    put(join(project.root, 'pnpm-lock.yaml'), '')

    expect((await program(path, 'dev')).file).toBe('yarn')
  })

  it('chooses it by the lockfile next to the file', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: 'vite' }))
    put(join(project.root, 'pnpm-lock.yaml'), '')

    expect((await program(path, 'dev')).file).toBe('pnpm')
  })

  it('finds the lockfile of a workspace in a folder above, up to the project root', async () => {
    const path = put(join(project.root, 'packages/web/package.json'), pkg({ dev: 'vite' }))
    put(join(project.root, 'yarn.lock'), '')

    expect((await program(path, 'dev')).file).toBe('yarn')
  })

  it('takes the nearest lockfile', async () => {
    const path = put(join(project.root, 'packages/web/package.json'), pkg({ dev: 'vite' }))
    put(join(project.root, 'yarn.lock'), '')
    put(join(project.root, 'packages/web/package-lock.json'), '')

    expect((await program(path, 'dev')).file).toBe('npm')
  })

  it('does not look above the project for a lockfile', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: 'vite' }))
    put(join(box, 'pnpm-lock.yaml'), '')

    expect((await program(path, 'dev')).file).toBe('npm')
  })

  it('does not take a folder called "..cache" for one above the project', async () => {
    const path = put(join(project.root, '..cache/web/package.json'), pkg({ dev: 'vite' }))
    put(join(project.root, '..cache/pnpm-lock.yaml'), '')

    expect((await program(path, 'dev')).file).toBe('pnpm')
  })

  it('falls back to npm without any hint, and to a lockfile for an unknown "packageManager"', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: 'vite' }, { packageManager: 'deno@1' }))
    expect((await program(path, 'dev')).file).toBe('npm')

    put(join(project.root, 'bun.lock'), '')
    expect((await program(path, 'dev')).file).toBe('bun')
  })

  it('runs the saved file: a script that is not in it is refused', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: 'vite' }))

    await expect(program(path, 'build')).rejects.toThrow(/no script/i)
  })

  it('refuses names that are no entry of the scripts block itself', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: 'vite' }))

    for (const name of ['toString', '__proto__', 'constructor', 'hasOwnProperty']) {
      await expect(program(path, name), name).rejects.toThrow(/no script/i)
    }
  })

  it('refuses a name that a package manager could take for an option', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ '--prefix=/tmp': 'x', '-r': 'y' }))

    await expect(program(path, '--prefix=/tmp')).rejects.toThrow(/name/i)
    await expect(program(path, '-r')).rejects.toThrow(/name/i)
  })

  it('refuses an entry whose command is not a text', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: { nested: 'vite' }, count: 3 }))

    await expect(program(path, 'dev')).rejects.toThrow(/no script/i)
    await expect(program(path, 'count')).rejects.toThrow(/no script/i)
  })

  it('refuses a file that is no valid JSON, and one without a scripts object', async () => {
    const broken = put(join(project.root, 'package.json'), '{ "scripts": { "dev": "vite", } }')
    await expect(program(broken, 'dev')).rejects.toThrow(/JSON/)

    put(join(project.root, 'package.json'), pkg('dev'))
    await expect(program(broken, 'dev')).rejects.toThrow(/no script/i)

    put(join(project.root, 'package.json'), '[]')
    await expect(program(broken, 'dev')).rejects.toThrow(/no script/i)
  })

  it('refuses a file that is not named package.json', async () => {
    const other = put(join(project.root, 'composer.json'), pkg({ dev: 'vite' }))
    const bak = put(join(project.root, 'package.json.bak'), pkg({ dev: 'vite' }))

    await expect(program(other, 'dev')).rejects.toThrow(/package\.json/)
    await expect(program(bak, 'dev')).rejects.toThrow(/package\.json/)
  })

  it('refuses a path outside of the project, and one that is not clean', async () => {
    const outside = put(join(box, 'elsewhere/package.json'), pkg({ dev: 'vite' }))
    await expect(program(outside, 'dev')).rejects.toThrow()
    await expect(program(join(project.root, 'sub/../package.json'), 'dev')).rejects.toThrow()
    await expect(program('package.json', 'dev')).rejects.toThrow()
  })

  it('refuses a link that leads out of the project', async () => {
    put(join(box, 'elsewhere/package.json'), pkg({ dev: 'vite' }))
    mkdirSync(join(project.root, 'sub'))
    symlinkSync(join(box, 'elsewhere/package.json'), join(project.root, 'sub/package.json'))

    await expect(program(join(project.root, 'sub/package.json'), 'dev')).rejects.toThrow()
  })

  it('refuses a project that is not open and a file that is missing', async () => {
    const path = put(join(project.root, 'package.json'), pkg({ dev: 'vite' }))

    await expect(program(path, 'dev', 'unknown')).rejects.toThrow()
    await expect(program(join(project.root, 'missing/package.json'), 'dev')).rejects.toThrow()
  })
})
