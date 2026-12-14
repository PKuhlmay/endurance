import { describe, expect, it } from 'vitest'
import { parseRegExport, windowsEnv } from '../../src/main/environment/windows-env'

/** REG_EXPAND_SZ as `reg export` writes it: UTF-16 bytes in hex, wrapped with a backslash. */
function expandable(name: string, value: string): string {
  const bytes = [...Buffer.from(`${value}\0`, 'utf16le')].map((byte) => byte.toString(16).padStart(2, '0'))
  return `"${name}"=hex(2):${bytes.slice(0, 8).join(',')},\\\r\n  ${bytes.slice(8).join(',')}`
}

const exported = (...lines: string[]): string =>
  ['\uFEFFWindows Registry Editor Version 5.00', '', '[HKEY_CURRENT_USER\\Environment]', ...lines, '', ''].join(
    '\r\n',
  )

describe('an exported registry key', () => {
  it('gives plain and expandable strings, with umlauts and escaped characters', () => {
    const text = exported(
      '"PLAIN"="C:\\\\Tools \\"neu\\""',
      expandable('Path', '%USERPROFILE%\\Büro\\bin;C:\\x'),
      '"NUMBER"=dword:00000001',
      '',
      '[HKEY_CURRENT_USER\\Environment\\Sub]',
      '"OTHER"="no"',
    )

    expect(parseRegExport(text)).toEqual([
      { name: 'PLAIN', value: 'C:\\Tools "neu"', expand: false },
      { name: 'Path', value: '%USERPROFILE%\\Büro\\bin;C:\\x', expand: true },
    ])
  })
})

describe('the environment on Windows', () => {
  const base = {
    Path: 'C:\\Windows\\system32;C:\\only-in-app',
    USERPROFILE: 'C:\\Users\\Jörg',
    SystemRoot: 'C:\\Windows',
    USERNAME: 'Jörg',
    KEPT: 'yes',
  }
  const machine = [
    { name: 'Path', value: '%SystemRoot%\\system32;C:\\Git\\cmd', expand: true },
    { name: 'USERNAME', value: 'SYSTEM', expand: false },
  ]
  const user = [
    { name: 'PATH', value: '%userprofile%\\.local\\bin;%MISSING%\\bin', expand: true },
    { name: 'kept', value: 'from the registry', expand: false },
  ]

  it('has one PATH: the system’s, then the user’s, then what only the app had', () => {
    const env = windowsEnv(base, machine, user)

    expect(env['PATH']).toBe(
      'C:\\Windows\\system32;C:\\Git\\cmd;C:\\Users\\Jörg\\.local\\bin;%MISSING%\\bin;C:\\only-in-app',
    )
    expect(Object.keys(env).filter((name) => name.toLowerCase() === 'path')).toEqual(['PATH'])
  })

  it('takes the registry over what the app started with, whatever the case of the name', () => {
    const env = windowsEnv(base, machine, user)

    expect(env['KEPT']).toBe('from the registry')
    expect(Object.keys(env).filter((name) => name.toLowerCase() === 'kept')).toEqual(['KEPT'])
    // The system's key names its own account there.
    expect(env['USERNAME']).toBe('Jörg')
  })
})
