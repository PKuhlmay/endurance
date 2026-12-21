// Paths over the network and to devices are not handed to the file system (IDE-139).
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import * as files from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isCleanPath, mayReach } from '../../src/main/projects/paths'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'

// The calls that reach the file system are counted: a path over the network must reach none.
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    realpath: vi.fn(actual.realpath),
    lstat: vi.fn(actual.lstat),
    stat: vi.fn(actual.stat),
  }
})

const reached = (): number =>
  [files.realpath, files.lstat, files.stat].reduce(
    (count, call) => count + vi.mocked(call).mock.calls.length,
    0,
  )

const network = [
  '\\\\attacker\\share\\x',
  '//attacker/share/x',
  '\\\\?\\UNC\\attacker\\share\\x',
  '\\\\.\\pipe\\x',
  '/net/attacker/x',
]

describe('a path that may be looked at for a project', () => {
  it('is any path that is not over the network or to a device', () => {
    expect(mayReach('/home/x/project/a.ts', '/home/x/project')).toBe(true)
    expect(mayReach('/elsewhere/a.ts', '/home/x/project')).toBe(true)
    expect(mayReach('C:\\other\\a.ts', 'C:\\project')).toBe(true)
  })

  it('is such a path only inside the root of a project that lies there itself', () => {
    const share = '\\\\server\\share\\project'

    expect(network.filter((path) => mayReach(path, '/home/x/project'))).toEqual([])
    expect(network.filter((path) => mayReach(path, 'C:\\project'))).toEqual([])
    expect(mayReach(`${share}\\src\\a.ts`, share)).toBe(true)
    expect(mayReach(share, share)).toBe(true)
    // The case does not count on Windows, and a sibling that starts the same is not inside.
    expect(mayReach('\\\\SERVER\\Share\\Project\\a.ts', share)).toBe(true)
    expect(mayReach(`${share}-other\\a.ts`, share)).toBe(false)
    expect(mayReach('\\\\server\\share\\other\\a.ts', share)).toBe(false)
    expect(mayReach('/net/host/project/a.ts', '/net/host/project')).toBe(true)
  })
})

describe('a clean path', () => {
  it('is no Windows path with a device name or a stream', () => {
    for (const path of [
      'C:\\project\\nul',
      'C:\\project\\COM1.txt',
      'C:\\project\\a.txt:hidden',
      '\\\\server\\share\\con',
      'C:\\project\\a\u0001',
      // Windows drops the dots and spaces at the end of a name: `...` would not be the name.
      'C:\\project\\...',
      'C:\\project\\a. ',
    ]) {
      expect(isCleanPath(path, 'win32'), path).toBe(false)
    }
    for (const path of ['C:\\project\\a.txt', 'C:\\', '\\\\server\\share\\project\\src', 'C:\\project\\..data']) {
      expect(isCleanPath(path, 'win32'), path).toBe(true)
    }
  })

  it('still names a device on another system, where that is an ordinary name', () => {
    expect(isCleanPath('/home/x/nul', 'darwin')).toBe(true)
    expect(isCleanPath('/home/x/a:b', 'linux')).toBe(true)
  })
})

describe('the project registry', () => {
  let base: string
  let registry: ProjectRegistry

  beforeEach(() => {
    base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-security-')))
    registry = createProjectRegistry()
    vi.mocked(files.realpath).mockClear()
    vi.mocked(files.lstat).mockClear()
    vi.mocked(files.stat).mockClear()
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('rejects a path over the network without a call to the file system', async () => {
    const root = join(base, 'weather')
    mkdirSync(root)
    const { id } = await registry.open(root)
    const before = reached()

    for (const path of network) {
      await expect(registry.resolvePath(id, path), path).rejects.toThrow('outside')
      await expect(registry.resolveEntry(id, path), path).rejects.toThrow('outside')
    }

    expect(reached()).toBe(before)
  })

  it('refuses to open a path over the network that was not allowed, without a call either', async () => {
    registry.allow(join(base))
    const before = reached()

    for (const path of network) {
      await expect(registry.openAllowed(path), path).rejects.toThrow('not allowed')
    }

    expect(reached()).toBe(before)
    expect(registry.list()).toEqual([])
  })
})
