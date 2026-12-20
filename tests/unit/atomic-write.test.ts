import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeFileAtomically } from '../../src/main/atomic-write'
import { onWindows } from './mac-only'

describe('writing a file of the data folder', () => {
  let folder: string

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'endurance-atomic-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const modeOf = (path: string): number => statSync(path).mode & 0o777

  it('writes the content, makes the folder, and leaves nothing next to it', () => {
    const file = join(folder, 'a', 'b', 'state.json')

    writeFileAtomically(file, '{"a":1}\n')

    expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n')
    expect(readdirSync(join(folder, 'a', 'b'))).toEqual(['state.json'])
  })

  it('replaces what is there', () => {
    const file = join(folder, 'state.json')
    writeFileSync(file, 'old')

    writeFileAtomically(file, 'new')

    expect(readFileSync(file, 'utf8')).toBe('new')
  })

  // The files hold the Jira account, the open projects and their paths (IDE-142).
  it.skipIf(onWindows)('is readable by the user only: a new file, and one that was open to all', () => {
    const fresh = join(folder, 'fresh.json')
    const old = join(folder, 'old.json')
    writeFileSync(old, 'old')
    chmodSync(old, 0o644)

    writeFileAtomically(fresh, 'x')
    writeFileAtomically(old, 'y')

    expect(modeOf(fresh).toString(8)).toBe('600')
    expect(modeOf(old).toString(8)).toBe('600')
  })

  it.skipIf(onWindows)('makes the folders it has to make closed to others', () => {
    writeFileAtomically(join(folder, 'new', 'deeper', 'a.json'), 'x')

    expect(modeOf(join(folder, 'new')).toString(8)).toBe('700')
    expect(modeOf(join(folder, 'new', 'deeper')).toString(8)).toBe('700')
  })

  it.skipIf(onWindows)('never follows a link that somebody put where the temporary file goes', () => {
    const file = join(folder, 'state.json')
    const victim = join(folder, 'victim.txt')
    writeFileSync(victim, 'KEEP')
    // What a predictable name would be: the file, the process, `.tmp`.
    symlinkSync(victim, `${file}.${process.pid}.tmp`)

    writeFileAtomically(file, 'content')

    expect(readFileSync(victim, 'utf8')).toBe('KEEP')
    expect(readFileSync(file, 'utf8')).toBe('content')
  })

  it('fails, and leaves the other files as they were, when it cannot write', () => {
    const file = join(folder, 'state.json')
    writeFileSync(file, 'old')
    // A file where the file's folder should be.
    const blocked = join(folder, 'blocked')
    writeFileSync(blocked, 'a file')

    expect(() => writeFileAtomically(join(blocked, 'state.json'), 'x')).toThrow()
    expect(readFileSync(file, 'utf8')).toBe('old')
    expect(readdirSync(folder).sort()).toEqual(['blocked', 'state.json'])
  })
})
