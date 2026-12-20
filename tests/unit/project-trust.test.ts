import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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

  it('starts over from the old lists when the file is broken', () => {
    mkdirSync(join(base, 'data'))
    writeFileSync(file, '{ not json')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const trust = createProjectTrust(file, () => ['/p/weather'])

    expect(trust.isTrusted('/p/weather')).toBe(true)
    expect(saved()).toEqual({ version: 1, folders: ['/p/weather'] })
    error.mockRestore()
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
