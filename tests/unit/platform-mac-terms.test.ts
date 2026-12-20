import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tokenStoreProblem } from '../../src/main/jira/token-store'
import { findSourcekitLsp, findSwiftProject, prepareSwift } from '../../src/main/language/swift'
import { findOnPath } from '../../src/main/platform'
import { fileManagerName, secretStoreName, secretStoreWord, systemName } from '../../src/renderer/src/platform'
import { memoryFootnote } from '../../src/renderer/src/usage/format'
import { resolve, type LocalizedText } from '../../src/shared/i18n'
import { onWindows } from './mac-only'

/** The sentence a text reads in German. */
const words = (text: LocalizedText | null): string | null =>
  text === null ? null : resolve('de', text)

describe('the words for the places of the system', () => {
  it('names the program that shows folders', () => {
    expect([fileManagerName('darwin'), fileManagerName('win32'), fileManagerName('linux')]).toEqual([
      'Finder',
      'Explorer',
      'Dateimanager',
    ])
  })

  it('names the place for secrets, short and with its owner', () => {
    expect(secretStoreWord('darwin')).toBe('Schlüsselbund')
    expect(secretStoreName('darwin')).toBe('Schlüsselbund dieses Macs')
    expect(secretStoreName('linux')).toBe('Schlüsselspeicher dieses Systems')
    expect(secretStoreName('win32')).toBe('Anmeldeinformationsspeicher von Windows')
  })

  it('names the system, and says what the memory figure is', () => {
    expect(systemName('linux')).toBe('Linux')
    expect(memoryFootnote('rss', 'linux')).toContain('was Linux als Speicher der App zählt')
    expect(memoryFootnote('footprint', 'darwin')).toContain('Aktivitätsanzeige')
    expect(memoryFootnote('footprint', 'linux')).toContain('PSS')
    expect(memoryFootnote('footprint', 'linux')).not.toContain('Aktivitätsanzeige')
  })
})

describe('whether the Jira token may be kept', () => {
  it('refuses the unencrypted store of Linux and says why', () => {
    const problem = words(tokenStoreProblem('linux', true, 'basic_text'))
    expect(problem).toContain('unverschlüsselt')
    expect(problem).toContain('nicht gespeichert')
  })

  it('accepts an encrypted store, and refuses one that is not there', () => {
    expect(tokenStoreProblem('linux', true, 'gnome_libsecret')).toBeNull()
    expect(tokenStoreProblem('darwin', true, null)).toBeNull()
    expect(words(tokenStoreProblem('darwin', false, null))).toContain('Schlüsselbund')
    expect(words(tokenStoreProblem('linux', false, 'kwallet6'))).toContain(
      'Schlüsselspeicher des Systems',
    )
  })
})

describe('programs on the PATH', () => {
  it('finds the first one, and skips empty entries', () => {
    const present = new Set(['/b/tool', '/c/tool'])
    expect(findOnPath('tool', '::/a:/b:/c', (file) => present.has(file))).toBe('/b/tool')
    expect(findOnPath('tool', '/a', () => false)).toBeNull()
    expect(findOnPath('tool', undefined, () => true)).toBeNull()
  })
})

describe('Swift without Xcode', () => {
  let box = ''
  beforeEach(() => {
    box = mkdtempSync(join(tmpdir(), 'endurance-swift-'))
  })
  afterEach(() => rmSync(box, { recursive: true, force: true }))

  it('takes sourcekit-lsp from the PATH, and says so if it is missing', async () => {
    const bin = join(box, 'bin')
    mkdirSync(bin)
    // On Windows the tool is a .exe and the PATH is split at ';' (the platform decides both).
    const platform = onWindows ? 'win32' : 'linux'
    const tool = join(bin, onWindows ? 'sourcekit-lsp.exe' : 'sourcekit-lsp')
    writeFileSync(tool, '#!/bin/sh\n', { mode: 0o755 })
    await expect(findSourcekitLsp({ PATH: bin }, undefined, platform)).resolves.toBe(tool)
    await expect(findSourcekitLsp({ PATH: join(box, 'none') }, undefined, platform)).rejects.toThrow(
      'sourcekit-lsp not found in the PATH',
    )
  })

  it('does not look for Xcode projects', async () => {
    mkdirSync(join(box, 'App.xcodeproj'))
    expect(await findSwiftProject(box, 'darwin')).toMatchObject({ kind: 'xcode', project: 'App.xcodeproj' })
    expect(await findSwiftProject(box, 'linux')).toBeNull()
    writeFileSync(join(box, 'Package.swift'), '// swift-tools-version:5.9\n')
    expect(await findSwiftProject(box, 'linux')).toMatchObject({ kind: 'package' })
    await expect(prepareSwift(box, {}, undefined, 'linux')).resolves.toBeUndefined()
  })
})
