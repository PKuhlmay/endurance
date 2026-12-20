import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The recursive watch of the project, with the file system and the platform replaced.
const system = vi.hoisted(() => ({
  platform: 'linux' as NodeJS.Platform,
  watches: [] as {
    target: string
    closed: boolean
    /** What the file system would say. */
    emit: (filename: string) => void
    fail: (error: Error) => void
  }[],
  failOn: null as string | null,
}))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    existsSync: () => true,
    watch: (target: string, ...rest: unknown[]) => {
      if (target === system.failOn) throw new Error(`cannot watch ${target}`)
      const callback = rest.find((each) => typeof each === 'function') as
        | ((event: string, filename: string) => void)
        | undefined
      let onError: (error: Error) => void = () => {}
      const entry = {
        target,
        closed: false,
        emit: (filename: string) => callback?.('change', filename),
        fail: (error: Error) => onError(error),
      }
      system.watches.push(entry)
      return {
        on: (_event: string, handler: (error: Error) => void) => {
          onError = handler
        },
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

describe('one recursive watch for each folder, however many ask (IDE-181)', () => {
  beforeEach(() => {
    system.platform = 'darwin'
    system.watches = []
    system.failOn = null
  })
  afterEach(() => vi.restoreAllMocks())

  it('opens one watch for the file tree and the git status of a project, and gives both the events', () => {
    const files: (string | null)[] = []
    const git: (string | null)[] = []
    const first = watchRecursively('/work/app', (name) => files.push(name), () => {})
    const second = watchRecursively('/work/app', (name) => git.push(name), () => {})

    expect(system.watches.map((watch) => watch.target)).toEqual(['/work/app'])
    system.watches[0]?.emit('src/a.ts')
    expect(files).toEqual(['src/a.ts'])
    expect(git).toEqual(['src/a.ts'])

    first.close()
    expect(system.watches[0]?.closed, 'the other still needs it').toBe(false)
    system.watches[0]?.emit('b.ts')
    expect(files).toEqual(['src/a.ts'])
    expect(git).toEqual(['src/a.ts', 'b.ts'])

    second.close()
    expect(system.watches[0]?.closed).toBe(true)
  })

  it('keeps one watch of another folder apart, and opens a new one after all let go', () => {
    const a = watchRecursively('/work/app', () => {}, () => {})
    const b = watchRecursively('/work/other', () => {}, () => {})
    expect(system.watches.map((watch) => watch.target)).toEqual(['/work/app', '/work/other'])

    a.close()
    b.close()
    const again = watchRecursively('/work/app', () => {}, () => {})
    expect(system.watches.map((watch) => watch.target)).toEqual([
      '/work/app',
      '/work/other',
      '/work/app',
    ])
    again.close()
  })

  it('tells everybody when the watch fails, drops it, and starts a new one for the next', () => {
    const errors: string[] = []
    const first = watchRecursively('/work/app', () => {}, (error) => errors.push(`first ${error.message}`))
    const second = watchRecursively('/work/app', () => {}, (error) => errors.push(`second ${error.message}`))

    system.watches[0]?.fail(new Error('gone'))
    expect(errors).toEqual(['first gone', 'second gone'])
    expect(system.watches[0]?.closed).toBe(true)

    first.close()
    second.close()
    const next = watchRecursively('/work/app', () => {}, () => {})
    expect(system.watches).toHaveLength(2)
    expect(system.watches[1]?.closed).toBe(false)
    next.close()
  })

  it('gives an event to the others when one of the listeners throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: (string | null)[] = []
    const a = watchRecursively('/work/app', () => { throw new Error('broken') }, () => {})
    const b = watchRecursively('/work/app', (name) => seen.push(name), () => {})

    system.watches[0]?.emit('x')

    expect(seen).toEqual(['x'])
    a.close()
    b.close()
  })
})
