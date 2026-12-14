/*
 * The everyday paths through the app on Windows (IDE-118 to IDE-120), against real programs:
 * PowerShell, Git for Windows, npm, a language server and the curl of the system. The other specs
 * are written for zsh and join the Windows job with IDE-122.
 */
import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type Endurance } from './harness'

test.skip(process.platform !== 'win32', 'only Windows: the other specs cover this elsewhere')

// A runner starts PowerShell and the servers much slower than a developer's machine.
test.setTimeout(180_000)
const patient = { timeout: 90_000 }

const tree = (page: Page, name: string): Locator =>
  page.getByRole('treeitem', { name: new RegExp(`^${name.replace(/\./g, '\\.')}( |,|$)`) })
const code = (page: Page): Locator => page.locator('.cm-content').filter({ visible: true })
const terminalInput = (page: Page): Locator =>
  page.getByTestId('terminal-pane').filter({ visible: true }).locator('.xterm textarea').last()

function write(folder: string, file: string, content: string): void {
  mkdirSync(dirname(join(folder, file)), { recursive: true })
  writeFileSync(join(folder, file), content)
}

/** A project with a subfolder, a TypeScript error, a package script and one Git commit. */
async function openDemo(endurance: Endurance): Promise<string> {
  const folder = endurance.createFolder('demo')
  write(folder, 'README.md', '# Demo\n')
  write(folder, 'src/app/main.ts', "export const count: number = 'many'\n")
  write(folder, 'tsconfig.json', '{ "compilerOptions": { "strict": true }, "include": ["src"] }\n')
  write(folder, 'package.json', JSON.stringify({ scripts: { hello: 'echo done> script.txt' } }, null, 2))
  write(folder, 'package-lock.json', '{}\n')
  const git = (...args: string[]): void => {
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: folder,
    })
  }
  git('init', '-b', 'main')
  git('add', '.')
  git('commit', '-m', 'Start')
  await endurance.openProjects('demo')
  return folder
}

const read = (file: string): string => (existsSync(file) ? readFileSync(file, 'utf8') : '')

test.afterEach(async ({ endurance }, testInfo) => {
  await endurance.page.screenshot({ path: testInfo.outputPath('window.png') })
})

test('opens a file in a subfolder, with tab and error from the language server', async ({
  endurance,
}) => {
  const { page } = endurance
  await openDemo(endurance)

  await tree(page, 'src').click()
  await tree(page, 'app').click()
  await tree(page, 'main.ts').click()

  await expect(code(page)).toContainText('export const count')
  await expect(page.getByRole('tab', { name: 'main.ts', exact: true })).toBeVisible()
  await expect(page.locator('.cm-lintRange-error').first()).toBeVisible(patient)
})

test('shows a change that was made outside, in the Git changes', async ({ endurance }) => {
  const { page } = endurance
  const folder = await openDemo(endurance)
  await expect(page.getByTestId('area-changes')).toBeVisible()

  writeFileSync(join(folder, 'src/app/main.ts'), 'export const count = 1\n')

  await expect(page.getByTestId('area-changes')).toContainText('main.ts', patient)
})

test('runs a command in PowerShell, in the project folder', async ({ endurance }) => {
  const { page } = endurance
  const folder = await openDemo(endurance)
  await expect(page.getByRole('tab', { name: 'PowerShell', exact: true })).toBeVisible(patient)

  await terminalInput(page).focus()
  await page.keyboard.type('Set-Content ran.txt "smoke-$(6*7) $PWD"')
  await page.keyboard.press('Enter')

  await expect.poll(() => read(join(folder, 'ran.txt')), patient).toMatch(/^smoke-42 .*\\demo\s*$/i)
})

test('runs a script of the package.json', async ({ endurance }) => {
  const { page } = endurance
  const folder = await openDemo(endurance)

  await tree(page, 'package.json').click()
  await page.locator('.cm-runScript').filter({ visible: true }).first().click()

  await expect.poll(() => read(join(folder, 'script.txt')), patient).toContain('done')
})

/** A key stroke as Windows delivers it, through the menu's shortcuts too, unlike Playwright's. */
async function sendKeys(endurance: Endurance, keys: string): Promise<void> {
  await endurance.app.evaluate(({ app, BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    // On top, or Windows leaves the keyboard with the program that started the test.
    window?.setAlwaysOnTop(true)
    window?.show()
    app.focus({ steal: true })
    window?.focus()
  })
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `(New-Object -ComObject WScript.Shell).AppActivate(${endurance.app.process().pid}) | Out-Null; ` +
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`,
  ])
}

// Reads the keyboard as claude does: raw, so that no shell pastes on its own behalf.
const rawReader = `
const fs = require('node:fs')
process.stdin.setRawMode(true)
process.stdin.on('data', (data) => fs.appendFileSync('keys.txt', data))
fs.writeFileSync('ready.txt', 'ready')
`

test('pastes with Strg+V into a program that reads the keyboard itself, once', async ({
  endurance,
}) => {
  const { app, page } = endurance
  const folder = await openDemo(endurance)
  write(folder, 'raw.js', rawReader)
  await expect(page.getByRole('tab', { name: 'PowerShell', exact: true })).toBeVisible(patient)
  await terminalInput(page).focus()
  await page.keyboard.type('node raw.js')
  await page.keyboard.press('Enter')
  await expect.poll(() => read(join(folder, 'ready.txt')), patient).toBe('ready')
  await app.evaluate(({ clipboard }) => clipboard.writeText('from the clipboard'))
  // First a plain letter: without it, nothing arriving could also mean that no key reached the window.
  await sendKeys(endurance, 'x')
  await expect.poll(() => read(join(folder, 'keys.txt'))).toBe('x')

  await sendKeys(endurance, '^v')

  await expect.poll(() => read(join(folder, 'keys.txt'))).toBe('xfrom the clipboard')
  // A second paste, by the menu's own shortcut, would come right after.
  await page.waitForTimeout(1000)
  expect(read(join(folder, 'keys.txt'))).toBe('xfrom the clipboard')
})

/*
 * A stand-in for claude where the native installer puts it, so that finding it, starting a script
 * with a path in its arguments, and the hooks with the system's curl are all real. Only on a
 * runner: on someone's machine that place may hold the real claude.
 */
const standIn = String.raw`
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const args = process.argv.slice(2)
const option = (name) => args[args.indexOf(name) + 1]
const hooks = JSON.parse(fs.readFileSync(option('--settings'), 'utf8')).hooks
const runs = ['SessionStart', 'PermissionRequest'].map((event) => {
  const hook = hooks[event][0].hooks[0]
  const input = JSON.stringify({ hook_event_name: event, session_id: option('--session-id'), tool_name: 'Bash' })
  const ran = spawnSync(hook.command, hook.args, { input, encoding: 'utf8' })
  return { event, status: ran.status, error: String(ran.error ?? ran.stderr) }
})
fs.writeFileSync('claude.json', JSON.stringify(runs))
setInterval(() => {}, 1000)
`

test('starts claude, and its hooks reach the app', async ({ endurance }) => {
  const bin = join(homedir(), '.local', 'bin')
  test.skip(!process.env['CI'] || existsSync(join(bin, 'claude.cmd')), 'only on a runner without claude')
  write(bin, 'claude-stand-in.js', standIn)
  write(bin, 'claude.cmd', '@node "%~dp0claude-stand-in.js" %*\r\n')
  try {
    const { page } = endurance
    const folder = await openDemo(endurance)

    await page.getByRole('button', { name: 'Sitzung starten' }).click()

    await expect.poll(() => read(join(folder, 'claude.json')), patient).not.toBe('')
    expect(JSON.parse(read(join(folder, 'claude.json')))).toEqual([
      { event: 'SessionStart', status: 0, error: '' },
      { event: 'PermissionRequest', status: 0, error: '' },
    ])
    await expect(page.getByText(/wartet/).first()).toBeVisible(patient)
  } finally {
    rmSync(join(bin, 'claude.cmd'), { force: true })
    rmSync(join(bin, 'claude-stand-in.js'), { force: true })
  }
})
