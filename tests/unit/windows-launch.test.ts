import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findClaude } from '../../src/main/claude/program'
import { buildHookSettings } from '../../src/main/claude/status/hook-settings'
import { commandLine, findOnPath, programFile } from '../../src/main/platform'
import { runRipgrep } from '../../src/main/search/ripgrep'
import { startClone } from '../../src/main/start/clone'
import { shellProgram } from '../../src/main/terminal/programs'
import { resolve as writeOut } from '../../src/shared/i18n'
import { onWindows } from './mac-only'

let box: string
beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'endurance-windows-'))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

function install(folder: string, file: string): string {
  mkdirSync(join(box, folder), { recursive: true })
  writeFileSync(join(box, folder, file), '', { mode: 0o755 })
  return join(box, folder, file)
}

describe('finding a program on Windows', () => {
  it('splits the PATH at semicolons and tries the endings that can be started', () => {
    const found = new Set(['C:\\tools\\pnpm.cmd'])

    expect(findOnPath('pnpm', 'C:\\none;C:\\tools\\', (file) => found.has(file), 'win32')).toBe(
      'C:\\tools\\pnpm.cmd',
    )
  })

  it('finds claude as a program or as the script that npm installs, not the desktop app', async () => {
    const script = install('npm', 'claude.cmd')
    const program = install('native', 'claude.exe')
    install('Microsoft/WindowsApps', 'claude.exe')
    const path = (...folders: string[]): string => folders.map((folder) => join(box, folder)).join(';')

    await expect(findClaude(path('Microsoft/WindowsApps', 'npm'), 'win32')).resolves.toBe(script)
    await expect(findClaude(path('native', 'npm'), 'win32')).resolves.toBe(program)
  })
})

// Windows looks for a bare name in the working folder first, so a rg.exe in a project would run.
describe('a program that is started in a folder of the user', () => {
  const only = (...files: string[]) => (file: string): boolean => files.includes(file)

  it('is named by its place in the PATH, whatever the case of that variable', () => {
    const found = only('C:\\Program Files\\Git\\cmd\\git.exe')

    for (const env of [
      { PATH: 'C:\\none;C:\\Program Files\\Git\\cmd' },
      { Path: 'C:\\none;"C:\\Program Files\\Git\\cmd"' },
    ]) {
      expect(programFile('git', env, 'win32', found)).toBe('C:\\Program Files\\Git\\cmd\\git.exe')
    }
  })

  it('is not taken from a folder that depends on the working folder, and not from a script', () => {
    const found = only('.\\rg.exe', 'bin\\rg.exe', '\\rg.exe', 'C:\\npm\\rg.cmd')

    expect(programFile('rg', { PATH: '.;bin;\\;C:\\npm' }, 'win32', found)).toBeNull()
    expect(programFile('rg', {}, 'win32', found)).toBeNull()
  })

  // IDE-134: a relative entry (".", "bin", "node_modules/.bin") is found in the working folder.
  it('is named by its place elsewhere too, and never taken from a relative entry', () => {
    const found = only('/usr/bin/rg', 'rg', 'bin/rg', './rg', 'node_modules/.bin/rg')

    expect(programFile('rg', { PATH: ':.:bin:node_modules/.bin:/usr/bin' }, 'darwin', found)).toBe('/usr/bin/rg')
    expect(programFile('rg', { PATH: '.:bin:node_modules/.bin' }, 'linux', found)).toBeNull()
    expect(programFile('rg', {}, 'linux', found)).toBeNull()
  })

  it('is not taken from a relative entry by findOnPath either', () => {
    expect(findOnPath('pnpm', 'bin:/opt/pnpm', only('bin/pnpm', '/opt/pnpm/pnpm'), 'linux')).toBe('/opt/pnpm/pnpm')
    expect(findOnPath('pnpm', '.;C:\\npm', only('.\\pnpm.cmd', 'C:\\npm\\pnpm.cmd'), 'win32')).toBe('C:\\npm\\pnpm.cmd')
  })

  // The bare name would start these; the Windows way looks for an .exe and finds none.
  const noWindows = ' (not on Windows: the programs are shell scripts)'
  it.skipIf(onWindows)(`does not run ripgrep by its bare name${noWindows}`, async () => {
    writeFileSync(install('bin', 'rg'), '#!/bin/sh\nexit 0\n')

    const end = await runRipgrep({
      args: [],
      cwd: box,
      env: { PATH: join(box, 'bin') },
      separator: 10,
      maxRecordBytes: 100,
      timeoutMs: 5000,
      signal: new AbortController().signal,
      onRecord: () => true,
      onLongRecord: () => undefined,
      platform: 'win32',
    })

    expect(end).toMatchObject({ code: null, spawnError: { code: 'ENOENT' }, timedOut: false })
  })

  it.skipIf(onWindows)(`does not clone with git by its bare name${noWindows}`, async () => {
    writeFileSync(install('bin', 'git'), '#!/bin/sh\nexit 1\n')

    const { done } = startClone({
      address: 'https://example.com/a.git',
      target: join(box, 'a'),
      env: { PATH: join(box, 'bin') },
      onProgress: () => undefined,
      platform: 'win32',
    })

    const outcome = await done
    expect('message' in outcome ? writeOut('de', outcome.message) : null).toBe(
      'git wurde nicht gefunden.',
    )
    expect(readdirSync(box)).toEqual(['bin'])
  })
})

describe('starting a program on Windows', () => {
  it('runs a script through cmd, each word quoted where it needs it', () => {
    expect(
      commandLine('C:\\Users\\A B\\npm\\claude.cmd', ['--settings', 'C:\\Users\\A B\\s.json'], 'win32', 'cmd.exe'),
    ).toEqual({
      file: 'cmd.exe',
      args: '/d /s /c ""C:\\Users\\A B\\npm\\claude.cmd" --settings "C:\\Users\\A B\\s.json""',
    })
  })

  it('refuses a word that cmd would read as more than text (IDE-139)', () => {
    for (const word of ['a"b', '100%', '%PATH%', 'a^b', 'hi!', 'a\nb', 'a\r', '& calc &"', 'a\0b']) {
      expect(() => commandLine('C:\\npm\\claude.cmd', ['--x', word], 'win32', 'cmd.exe'), word).toThrow(
        'Not a safe argument',
      )
    }
    expect(() => commandLine('C:\\100%\\pnpm.bat', [], 'win32', 'cmd.exe')).toThrow('Not a safe argument')
    // Characters that stay harmless inside the quotes go through.
    expect(commandLine('C:\\npm\\pnpm.cmd', ['run', 'a & b|c<d>(e)'], 'win32', 'cmd.exe').args).toBe(
      '/d /s /c "C:\\npm\\pnpm.cmd run "a & b|c<d>(e)""',
    )
  })

  it('leaves a real program, and everything on other systems, as it is', () => {
    expect(commandLine('C:\\bin\\claude.exe', ['--resume'], 'win32', 'cmd.exe')).toEqual({
      file: 'C:\\bin\\claude.exe',
      args: ['--resume'],
    })
    expect(commandLine('/bin/x.cmd', ['a b'], 'darwin', 'cmd.exe')).toEqual({
      file: '/bin/x.cmd',
      args: ['a b'],
    })
  })

  it('starts PowerShell without the flags of a login shell', () => {
    expect(shellProgram({ shell: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' })).toEqual({
      file: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
      args: ['-NoLogo'],
      title: 'PowerShell',
    })
  })
})

describe('the hooks of Claude on Windows', () => {
  it('start curl itself, with no shell in between', () => {
    const settings = buildHookSettings('C:\\data\\a.curl', 'win32', 'C:\\Windows')

    expect(settings.hooks['Stop']?.[0]?.hooks[0]).toEqual({
      type: 'command',
      command: 'C:\\Windows\\System32\\curl.exe',
      args: [
        '-q',
        '--silent',
        '--output',
        'NUL',
        '--noproxy',
        '*',
        '--connect-timeout',
        '1',
        '--max-time',
        '1',
        '--header',
        'Content-Type: application/json',
        '--header',
        'Expect:',
        '--data-binary',
        '@-',
        '--config',
        'C:\\data\\a.curl',
      ],
      timeout: 5,
    })
  })
})
