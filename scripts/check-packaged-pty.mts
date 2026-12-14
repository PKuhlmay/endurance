// Run by Electron as plain Node (no window, no app), with the Resources folder of the packaged
// app: loads node-pty as the packaged main process does, and starts a shell through the packaged
// spawn-helper.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type * as NodePty from 'node-pty'

function fail(reason: string): never {
  console.error(reason)
  process.exit(1)
}

const resources = process.argv[2] ?? fail('No Resources folder given')
const fromMain = createRequire(join(resources, 'app.asar', 'out', 'main', 'index.js'))
const found = fromMain.resolve('node-pty')
if (!found.startsWith(join(resources, 'app.asar'))) {
  fail(`The packaged main process would load node-pty from ${found}`)
}

const { spawn } = fromMain('node-pty') as typeof NodePty
// zsh without any startup file on a Mac; elsewhere the plain shell, which every system has. On
// Windows that is cmd, which cannot tell whether it is on a terminal, and needs the system's
// variables; the arithmetic there is `set /a`.
const command = 'test -t 1 && echo "on-a-terminal-$((6*7))"'
const windows = process.platform === 'win32'
const [program, args] = windows
  ? [process.env['ComSpec'] ?? 'C:\\Windows\\System32\\cmd.exe', ['/d', '/c', 'set /a 1234*3']]
  : process.platform === 'darwin'
    ? ['/bin/zsh', ['-f', '-c', command]]
    : ['/bin/sh', ['-c', command]]
const expected = windows ? '3702' : 'on-a-terminal-42'
const shell = spawn(program as string, args as string[], {
  name: 'xterm-256color',
  cwd: windows ? resources : '/',
  env: windows ? process.env : { PATH: '/usr/bin:/bin' },
  cols: 80,
  rows: 24,
})
let output = ''
shell.onData((data) => (output += data))
shell.onExit(({ exitCode }) => {
  if (exitCode !== 0 || !output.includes(expected)) {
    fail(`The shell ended with code ${exitCode} and printed: ${JSON.stringify(output)}`)
  }
  console.log('A shell starts from the packaged node-pty.')
  process.exit(0)
})
setTimeout(() => fail('The shell did not end within 10 s'), 10_000)
