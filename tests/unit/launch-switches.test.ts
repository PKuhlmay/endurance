// Which command line switches an installed app refuses to start with (IDE-140): the ones that let
// another program drive it or run code in it.
import { describe, expect, it } from 'vitest'
import { refusedSwitch } from '../../src/main/window/launch-switches'

const packaged = (...args: string[]): string | null =>
  refusedSwitch(['/Applications/Endurance.app/Contents/MacOS/Endurance', ...args], true, 'darwin')

describe('refusedSwitch of an installed app', () => {
  it.each([
    '--remote-debugging-port=9222',
    '--remote-debugging-port=0',
    '--remote-debugging-pipe',
    '--remote-debugging-address=0.0.0.0',
    '--remote-allow-origins=*',
    '--inspect',
    '--inspect=0',
    '--inspect-brk=9229',
    '--inspect-port=9229',
    '--debug-port=5858',
    '--js-flags=--allow-natives-syntax',
    '--load-extension=/tmp/extension',
    '--disable-extensions-except=/tmp/extension',
    '--renderer-cmd-prefix=/tmp/wrapper',
    '--utility-cmd-prefix=/tmp/wrapper',
    '--gpu-launcher=/tmp/wrapper',
    '--browser-subprocess-path=/tmp/helper',
  ])('refuses %s', (argument) => {
    expect(packaged(argument)).toBe(argument.split('=')[0])
  })

  it('refuses a switch with one dash, in capitals, and among others', () => {
    expect(packaged('-remote-debugging-port=0')).toBe('-remote-debugging-port')
    expect(packaged('--Remote-Debugging-Port=0')).toBe('--Remote-Debugging-Port')
    expect(packaged('/project', '--lang=de', '--inspect=0', '--no-sandbox')).toBe('--inspect')
  })

  it('refuses the Windows spelling of a switch there, and only there', () => {
    const windows = (...args: string[]): string | null => refusedSwitch(['Endurance.exe', ...args], true, 'win32')

    expect(windows('/remote-debugging-port=0')).toBe('/remote-debugging-port')
    expect(packaged('/remote-debugging-port=0')).toBeNull()
  })

  it('lets everything else through, also what only looks alike', () => {
    expect(packaged()).toBeNull()
    expect(packaged('/Users/me/project', '--lang=de', '--no-sandbox')).toBeNull()
    expect(packaged('--inspector-theme=dark', '--remote-debugging')).toBeNull()
    // A path is no switch, and nothing after `--` is one.
    expect(packaged('/tmp/--inspect=0/file.ts')).toBeNull()
    expect(packaged('--', '--remote-debugging-port=0')).toBeNull()
  })

  it('does not look at the program itself', () => {
    expect(refusedSwitch(['--inspect=0'], true, 'darwin')).toBeNull()
  })
})

describe('refusedSwitch of an unpackaged app', () => {
  it('refuses nothing: `pnpm dev` and Playwright start it with these switches', () => {
    const unpackaged = (...args: string[]): string | null => refusedSwitch(['electron', ...args], false, 'darwin')

    expect(unpackaged('--inspect=0', '--remote-debugging-port=0')).toBeNull()
  })
})
