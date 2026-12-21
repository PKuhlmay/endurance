import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMemoryTrust,
  createProjectTrust,
  rootsOfSavedProjects,
} from '../../src/main/projects/trust'

// Absolute and clean on every system: on Windows a path needs a drive, `/p/weather` is not one.
const root = process.platform === 'win32' ? 'C:\\p' : '/p'
const weather = join(root, 'weather')
const cash = join(root, 'cash')
const photos = join(root, 'photos')
const other = join(root, 'x')
const wayUp = `${root}${sep}..${sep}cash`

let base: string
let file: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-trust-')))
  file = join(base, 'data', 'trusted-folders.json')
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const saved = (): unknown => JSON.parse(readFileSync(file, 'utf8'))

describe('the list of trusted folders (IDE-130)', () => {
  it('trusts nothing at first, and writes the file so that nothing is migrated again', () => {
    const trust = createProjectTrust(file, () => [])

    expect(trust.isTrusted(weather)).toBe(false)
    expect(saved()).toEqual({ version: 1, folders: [] })
  })

  it('trusts the folders of the lists from before once, when there is no file yet', () => {
    const trust = createProjectTrust(file, () => [weather, cash])

    expect([trust.isTrusted(weather), trust.isTrusted(cash)]).toEqual([true, true])
    expect(trust.isTrusted(photos)).toBe(false)
    expect(saved()).toEqual({ version: 1, folders: [cash, weather] })
  })

  it('does not look at the old lists again once the file is there', () => {
    createProjectTrust(file, () => [])
    const known = vi.fn(() => [weather])

    const trust = createProjectTrust(file, known)

    expect(known).not.toHaveBeenCalled()
    expect(trust.isTrusted(weather)).toBe(false)
  })

  it('keeps what is granted, across a restart', () => {
    createProjectTrust(file, () => []).grant(weather)

    expect(createProjectTrust(file, () => []).isTrusted(weather)).toBe(true)
    expect(saved()).toEqual({ version: 1, folders: [weather] })
  })

  it('ignores entries that are not clean absolute paths', () => {
    mkdirSync(join(base, 'data'))
    writeFileSync(
      file,
      JSON.stringify({ version: 1, folders: [weather, 'relative', wayUp, 3, null] }),
    )

    const trust = createProjectTrust(file, () => [])

    expect([weather, 'relative', wayUp, cash].map(trust.isTrusted)).toEqual([
      true,
      false,
      false,
      false,
    ])
  })

  describe('a file that is there but cannot be used (IDE-130)', () => {
    const damage = (content: string): void => {
      mkdirSync(join(base, 'data'), { recursive: true })
      writeFileSync(file, content)
    }
    const copies = (): string[] =>
      readdirSync(join(base, 'data')).filter((name) => name.startsWith('trusted-folders.json.damaged-'))
    const quiet = (): ReturnType<typeof vi.spyOn> => vi.spyOn(console, 'error').mockImplementation(() => {})

    it.each([
      ['no JSON', '{ not json'],
      ['no list', '{"version":1}'],
      ['an array', '[]'],
    ])('trusts nothing and does not migrate when it is %s, and leaves the file alone', (_name, content) => {
      damage(content)
      const known = vi.fn(() => [weather])
      const error = quiet()

      const trust = createProjectTrust(file, known)

      expect(known).not.toHaveBeenCalled()
      expect(trust.isTrusted(weather)).toBe(false)
      expect(readFileSync(file, 'utf8')).toBe(content)
      expect(copies()).toEqual([])
      error.mockRestore()
    })

    it('trusts nothing when the file cannot be read, as when it is a folder', () => {
      mkdirSync(file, { recursive: true })
      const known = vi.fn(() => [weather])
      const error = quiet()

      const trust = createProjectTrust(file, known)

      expect(known).not.toHaveBeenCalled()
      expect(trust.isTrusted(weather)).toBe(false)
      expect(statSync(file).isDirectory()).toBe(true)
      error.mockRestore()
    })

    it('keeps a copy of the damaged file before it writes the first grant', () => {
      damage('{ not json')
      const error = quiet()
      const trust = createProjectTrust(file, () => [weather])

      trust.grant(cash)

      expect(saved()).toEqual({ version: 1, folders: [cash] })
      const [copy = ''] = copies()
      expect(readFileSync(join(base, 'data', copy), 'utf8')).toBe('{ not json')
      expect(trust.isTrusted(weather)).toBe(false)
      error.mockRestore()
    })

    it('keeps one copy only, not one per grant', () => {
      damage('{ not json')
      const error = quiet()
      const trust = createProjectTrust(file, () => [])

      trust.grant(cash)
      trust.grant(weather)

      expect(copies()).toHaveLength(1)
      expect(saved()).toEqual({ version: 1, folders: [cash, weather] })
      error.mockRestore()
    })

    it('keeps the grant in memory and writes nothing when the copy cannot be made', () => {
      mkdirSync(file, { recursive: true })
      const error = quiet()
      const trust = createProjectTrust(file, () => [])

      trust.grant(cash)

      expect(trust.isTrusted(cash)).toBe(true)
      expect(statSync(file).isDirectory()).toBe(true)
      error.mockRestore()
    })

    it('still migrates when there is no file at all', () => {
      const trust = createProjectTrust(file, () => [weather])

      expect(trust.isTrusted(weather)).toBe(true)
    })
  })

  describe('taking trust back', () => {
    it('forgets a folder for good, and writes it', () => {
      const trust = createProjectTrust(file, () => [weather, cash])

      trust.revoke(weather)

      expect([trust.isTrusted(weather), trust.isTrusted(cash)]).toEqual([false, true])
      expect(saved()).toEqual({ version: 1, folders: [cash] })
      expect(createProjectTrust(file, () => []).isTrusted(weather)).toBe(false)
    })

    it('does not write for a folder that was not trusted', () => {
      const trust = createProjectTrust(file, () => [])
      rmSync(file)

      trust.revoke(weather)

      expect(existsSync(file)).toBe(false)
    })

    it('works in memory as well', () => {
      const trust = createMemoryTrust([weather])

      trust.revoke(weather)

      expect(trust.isTrusted(weather)).toBe(false)
    })
  })
})

describe('the folders of the lists from before', () => {
  it('reads the roots of recent-projects.json and of state.json alike', () => {
    const recent = join(base, 'recent-projects.json')
    const state = join(base, 'state.json')
    writeFileSync(
      recent,
      JSON.stringify({ version: 1, projects: [{ root: weather, openedAt: 1 }, { root: 'x' }] }),
    )
    writeFileSync(state, JSON.stringify({ version: 1, projects: [{ root: cash, files: [] }] }))

    expect(rootsOfSavedProjects(recent)).toEqual([weather])
    expect(rootsOfSavedProjects(state)).toEqual([cash])
  })

  it('reads nothing from a file that is missing or broken', () => {
    writeFileSync(join(base, 'broken.json'), 'nope')

    expect(rootsOfSavedProjects(join(base, 'missing.json'))).toEqual([])
    expect(rootsOfSavedProjects(join(base, 'broken.json'))).toEqual([])
  })
})

describe('the list in memory', () => {
  it('starts with what it is given', () => {
    const trust = createMemoryTrust([weather])
    trust.grant(cash)

    expect([trust.isTrusted(weather), trust.isTrusted(cash), trust.isTrusted(other)]).toEqual([
      true,
      true,
      false,
    ])
  })
})
