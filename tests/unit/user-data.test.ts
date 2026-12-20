import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { productName } from '../../package.json'
import { useDataFolder } from '../../src/main/user-data'
import { onWindows } from './mac-only'

describe('data folder', () => {
  let temp: string
  let appData: string

  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'endurance-data-'))
    appData = join(temp, 'Application Support')
  })
  afterEach(() => rmSync(temp, { recursive: true, force: true }))

  function apply(env: NodeJS.ProcessEnv) {
    const setPath = vi.fn()
    useDataFolder({ getPath: () => appData, setPath }, env)
    return setPath
  }

  it('is "Endurance IDE", never the folder of the older app called "Endurance"', () => {
    const setPath = apply({})

    expect(setPath).toHaveBeenCalledExactlyOnceWith('userData', join(appData, 'Endurance IDE'))
    expect(readdirSync(appData)).toEqual(['Endurance IDE'])
  })

  // Whatever asks for userData before the path is set gets, and creates, appData/<productName>.
  it('is also the product name, so that even the default of Electron is our own folder', () => {
    const setPath = apply({})

    expect(setPath).toHaveBeenCalledExactlyOnceWith('userData', join(appData, productName))
  })

  it('is the folder from ENDURANCE_USER_DATA when that is set', () => {
    const folder = join(temp, 'own', 'data')

    const setPath = apply({ ENDURANCE_USER_DATA: folder })

    expect(setPath).toHaveBeenCalledExactlyOnceWith('userData', folder)
    expect(existsSync(folder)).toBe(true)
    expect(existsSync(appData), 'nothing below Application Support').toBe(false)
  })

  it('resolves a relative ENDURANCE_USER_DATA', () => {
    const folder = join(temp, 'relative')

    const setPath = apply({ ENDURANCE_USER_DATA: relative(process.cwd(), folder) })

    expect(setPath).toHaveBeenCalledExactlyOnceWith('userData', folder)
  })

  // What is in it: the Jira account, the open projects, the paths of the user (IDE-142).
  it.skipIf(onWindows)('is closed to other users, a new folder and one that was open', () => {
    const fresh = join(temp, 'fresh')
    const old = join(temp, 'old')
    mkdirSync(old, { mode: 0o755 })
    chmodSync(old, 0o755)

    apply({ ENDURANCE_USER_DATA: fresh })
    apply({ ENDURANCE_USER_DATA: old })

    expect((statSync(fresh).mode & 0o777).toString(8)).toBe('700')
    expect((statSync(old).mode & 0o777).toString(8)).toBe('700')
  })

  it('goes on when the mode of the folder cannot be changed, as on a share or a folder of another user', () => {
    const setPath = vi.fn()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(() =>
      useDataFolder({ getPath: () => appData, setPath }, { ENDURANCE_USER_DATA: join(temp, 'x') }, () => {
        throw new Error('EPERM')
      }),
    ).not.toThrow()

    expect(setPath).toHaveBeenCalledOnce()
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })

  it('treats an empty ENDURANCE_USER_DATA as unset', () => {
    const setPath = apply({ ENDURANCE_USER_DATA: '' })

    expect(setPath).toHaveBeenCalledExactlyOnceWith('userData', join(appData, 'Endurance IDE'))
  })
})
