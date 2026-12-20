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
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMemoryTrust,
  createProjectTrust,
  rootsOfSavedProjects,
} from '../../src/main/projects/trust'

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

    expect(trust.isTrusted('/p/weather')).toBe(false)
    expect(saved()).toEqual({ version: 1, folders: [] })
  })

  it('trusts the folders of the lists from before once, when there is no file yet', () => {
    const trust = createProjectTrust(file, () => ['/p/weather', '/p/cash'])

    expect([trust.isTrusted('/p/weather'), trust.isTrusted('/p/cash')]).toEqual([true, true])
    expect(trust.isTrusted('/p/photos')).toBe(false)
    expect(saved()).toEqual({ version: 1, folders: ['/p/cash', '/p/weather'] })
  })

  it('does not look at the old lists again once the file is there', () => {
    createProjectTrust(file, () => [])
    const known = vi.fn(() => ['/p/weather'])

    const trust = createProjectTrust(file, known)

    expect(known).not.toHaveBeenCalled()
    expect(trust.isTrusted('/p/weather')).toBe(false)
  })

  it('keeps what is granted, across a restart', () => {
    createProjectTrust(file, () => []).grant('/p/weather')

    expect(createProjectTrust(file, () => []).isTrusted('/p/weather')).toBe(true)
    expect(saved()).toEqual({ version: 1, folders: ['/p/weather'] })
  })

  it('ignores entries that are not clean absolute paths', () => {
    mkdirSync(join(base, 'data'))
    writeFileSync(
      file,
      JSON.stringify({ version: 1, folders: ['/p/weather', 'relative', '/p/../cash', 3, null] }),
    )

    const trust = createProjectTrust(file, () => [])

    expect(['/p/weather', 'relative', '/p/../cash', '/p/cash'].map(trust.isTrusted)).toEqual([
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
      const known = vi.fn(() => ['/p/weather'])
      const error = quiet()

      const trust = createProjectTrust(file, known)

      expect(known).not.toHaveBeenCalled()
      expect(trust.isTrusted('/p/weather')).toBe(false)
      expect(readFileSync(file, 'utf8')).toBe(content)
      expect(copies()).toEqual([])
      error.mockRestore()
    })

    it('trusts nothing when the file cannot be read, as when it is a folder', () => {
      mkdirSync(file, { recursive: true })
      const known = vi.fn(() => ['/p/weather'])
      const error = quiet()

      const trust = createProjectTrust(file, known)

      expect(known).not.toHaveBeenCalled()
      expect(trust.isTrusted('/p/weather')).toBe(false)
      expect(statSync(file).isDirectory()).toBe(true)
      error.mockRestore()
    })

    it('keeps a copy of the damaged file before it writes the first grant', () => {
      damage('{ not json')
      const error = quiet()
      const trust = createProjectTrust(file, () => ['/p/weather'])

      trust.grant('/p/cash')

      expect(saved()).toEqual({ version: 1, folders: ['/p/cash'] })
      const [copy = ''] = copies()
      expect(readFileSync(join(base, 'data', copy), 'utf8')).toBe('{ not json')
      expect(trust.isTrusted('/p/weather')).toBe(false)
      error.mockRestore()
    })

    it('keeps one copy only, not one per grant', () => {
      damage('{ not json')
      const error = quiet()
      const trust = createProjectTrust(file, () => [])

      trust.grant('/p/cash')
      trust.grant('/p/weather')

      expect(copies()).toHaveLength(1)
      expect(saved()).toEqual({ version: 1, folders: ['/p/cash', '/p/weather'] })
      error.mockRestore()
    })

    it('keeps the grant in memory and writes nothing when the copy cannot be made', () => {
      mkdirSync(file, { recursive: true })
      const error = quiet()
      const trust = createProjectTrust(file, () => [])

      trust.grant('/p/cash')

      expect(trust.isTrusted('/p/cash')).toBe(true)
      expect(statSync(file).isDirectory()).toBe(true)
      error.mockRestore()
    })

    it('still migrates when there is no file at all', () => {
      const trust = createProjectTrust(file, () => ['/p/weather'])

      expect(trust.isTrusted('/p/weather')).toBe(true)
    })
  })

  describe('taking trust back', () => {
    it('forgets a folder for good, and writes it', () => {
      const trust = createProjectTrust(file, () => ['/p/weather', '/p/cash'])

      trust.revoke('/p/weather')

      expect([trust.isTrusted('/p/weather'), trust.isTrusted('/p/cash')]).toEqual([false, true])
      expect(saved()).toEqual({ version: 1, folders: ['/p/cash'] })
      expect(createProjectTrust(file, () => []).isTrusted('/p/weather')).toBe(false)
    })

    it('does not write for a folder that was not trusted', () => {
      const trust = createProjectTrust(file, () => [])
      rmSync(file)

      trust.revoke('/p/weather')

      expect(existsSync(file)).toBe(false)
    })

    it('works in memory as well', () => {
      const trust = createMemoryTrust(['/p/weather'])

      trust.revoke('/p/weather')

      expect(trust.isTrusted('/p/weather')).toBe(false)
    })
  })
})

describe('the folders of the lists from before', () => {
  it('reads the roots of recent-projects.json and of state.json alike', () => {
    const recent = join(base, 'recent-projects.json')
    const state = join(base, 'state.json')
    writeFileSync(
      recent,
      JSON.stringify({ version: 1, projects: [{ root: '/p/weather', openedAt: 1 }, { root: 'x' }] }),
    )
    writeFileSync(state, JSON.stringify({ version: 1, projects: [{ root: '/p/cash', files: [] }] }))

    expect(rootsOfSavedProjects(recent)).toEqual(['/p/weather'])
    expect(rootsOfSavedProjects(state)).toEqual(['/p/cash'])
  })

  it('reads nothing from a file that is missing or broken', () => {
    writeFileSync(join(base, 'broken.json'), 'nope')

    expect(rootsOfSavedProjects(join(base, 'missing.json'))).toEqual([])
    expect(rootsOfSavedProjects(join(base, 'broken.json'))).toEqual([])
  })
})

describe('the list in memory', () => {
  it('starts with what it is given', () => {
    const trust = createMemoryTrust(['/p/weather'])
    trust.grant('/p/cash')

    expect([trust.isTrusted('/p/weather'), trust.isTrusted('/p/cash'), trust.isTrusted('/p/x')]).toEqual([
      true,
      true,
      false,
    ])
  })
})
