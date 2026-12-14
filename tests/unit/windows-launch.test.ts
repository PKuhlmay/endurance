import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findClaude } from '../../src/main/claude/program'
import { buildHookSettings } from '../../src/main/claude/status/hook-settings'
import { commandLine, findOnPath } from '../../src/main/platform'
import { shellProgram } from '../../src/main/terminal/programs'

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

describe('starting a program on Windows', () => {
  it('runs a script through cmd, each word quoted where it needs it', () => {
    expect(
      commandLine('C:\\Users\\A B\\npm\\claude.cmd', ['--settings', 'C:\\Users\\A B\\s.json'], 'win32', 'cmd.exe'),
    ).toEqual({
      file: 'cmd.exe',
      args: '/d /s /c ""C:\\Users\\A B\\npm\\claude.cmd" --settings "C:\\Users\\A B\\s.json""',
    })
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
