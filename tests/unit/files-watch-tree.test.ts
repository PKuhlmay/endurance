import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The recursive watch of the project, with the file system and the platform replaced.
const system = vi.hoisted(() => ({
  platform: 'linux' as NodeJS.Platform,
  watches: [] as { target: string; closed: boolean }[],
  failOn: null as string | null,
}))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    existsSync: () => true,
    watch: (target: string) => {
      if (target === system.failOn) throw new Error(`cannot watch ${target}`)
      const entry = { target, closed: false }
      system.watches.push(entry)
      return {
        on: () => {},
        close: () => {
          entry.closed = true
        },
      }
    },
  }
})
vi.mock('../../src/main/platform', () => ({ currentPlatform: () => system.platform }))

import { emitPathChange, onDidChangePath } from '../../src/main/files/path-events'
import { watchRecursively } from '../../src/main/files/watcher'

describe('the path events of the watcher', () => {
  it('reaches every listener, also after one that throws (IDE-149)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: string[] = []
    const stops = [
      onDidChangePath(() => {
        throw new Error('broken listener')
      }),
      onDidChangePath((_projectId, relative) => seen.push(relative ?? '(all)')),
    ]

    expect(() => emitPathChange('p', 'src/a.ts')).not.toThrow()

    expect(seen).toEqual(['src/a.ts'])
    for (const stop of stops) stop()
  })
})

describe('the recursive watch of a project outside of macOS', () => {
  beforeEach(() => {
    system.platform = 'linux'
    system.watches = []
    system.failOn = null
  })
  afterEach(() => vi.restoreAllMocks())

  it('closes everything it opened when the watch above the project cannot be made (IDE-149)', () => {
    system.failOn = '/work'

    expect(() => watchRecursively('/work/app', () => {}, () => {})).toThrow('cannot watch /work')

    expect(system.watches.map((watch) => watch.closed)).toEqual(system.watches.map(() => true))
  })

  it('closes the watch above the project when the one on the project cannot be made', () => {
    system.failOn = '/work/app'

    expect(() => watchRecursively('/work/app', () => {}, () => {})).toThrow('cannot watch')

    expect(system.watches.every((watch) => watch.closed)).toBe(true)
  })

  it('closes both watches with the handle', () => {
    const tree = watchRecursively('/work/app', () => {}, () => {})
    expect(system.watches.map((watch) => watch.target).sort()).toEqual(['/work', '/work/app'])

    tree.close()

    expect(system.watches.every((watch) => watch.closed)).toBe(true)
  })
})
