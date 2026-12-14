import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readUpdateSettings, saveUpdateSettings } from '../../src/main/update/settings'

describe('the settings of the updater', () => {
  let folder = ''
  const file = (): string => join(folder, 'update.json')

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'endurance-update-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('is switched on, with no check yet, when there is no file', () => {
    expect(readUpdateSettings(file())).toEqual({ auto: true, lastCheck: null, skipped: null })
  })

  it('keeps what was saved', () => {
    saveUpdateSettings(file(), { auto: false, lastCheck: 1_700_000_000_000, skipped: '1.9.0' })

    expect(readUpdateSettings(file())).toEqual({ auto: false, lastCheck: 1_700_000_000_000, skipped: '1.9.0' })
    expect(readFileSync(file(), 'utf8')).toBe(
      '{\n  "auto": false,\n  "lastCheck": 1700000000000,\n  "skipped": "1.9.0"\n}\n',
    )
  })

  it('takes the default for a value that is not usable, and for a file that is not JSON', () => {
    writeFileSync(file(), JSON.stringify({ auto: 'no', lastCheck: 'yesterday', skipped: 7 }))
    expect(readUpdateSettings(file())).toEqual({ auto: true, lastCheck: null, skipped: null })

    writeFileSync(file(), JSON.stringify({ auto: false }))
    expect(readUpdateSettings(file())).toEqual({ auto: false, lastCheck: null, skipped: null })

    writeFileSync(file(), '{ not json')
    expect(readUpdateSettings(file())).toEqual({ auto: true, lastCheck: null, skipped: null })
  })
})
