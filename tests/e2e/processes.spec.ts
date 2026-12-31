import type { Locator, Page } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import {
  expect as claudeExpect,
  isAlive,
  openSession,
  projectTab,
  shownTerminal as shownSession,
  test as claudeTest,
} from './claude-fixtures'
import { fakeDoes } from './fake-claude'
import { answerQuestions, expect, keep, proceed, questions, test as base } from './harness'

/*
 * What runs, in the title bar, and stopping it (IDE-206). The programs are real ones: a server
 * that listens on a free port, started from a shell, from a package.json and by the fake claude.
 */

const zshrc = [
  'unset HISTFILE',
  'bindkey -e',
  "PS1='%% '",
  '[[ -t 0 ]] && : > "$ZDOTDIR/shell-$$"',
  '',
].join('\n')
const test = base.extend({ zshrc })

/** Listens on a free port and writes its pid and the port to `<name>.txt`. */
const server = `
const [name, stubborn] = process.argv.slice(2)
const listener = require('node:net').createServer()
if (stubborn) for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {})
listener.listen(0, '127.0.0.1', () => {
  require('node:fs').writeFileSync(name + '.txt', process.pid + ' ' + listener.address().port)
})
`

interface Server {
  pid: number
  port: number
}

async function serverOf(folder: string, name: string): Promise<Server> {
  const file = join(folder, `${name}.txt`)
  const read = (): string => (existsSync(file) ? readFileSync(file, 'utf8') : '')
  await expect.poll(read, { message: `the server ${name} listens` }).toMatch(/^\d+ \d+$/)
  const [pid = 0, port = 0] = read().split(' ').map(Number)
  return { pid, port }
}

const isOpen = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1')
    socket.on('connect', () => (socket.destroy(), resolve(true)))
    socket.on('error', () => resolve(false))
  })
async function isGone({ pid, port }: Server): Promise<void> {
  await expect.poll(() => isAlive(pid), { message: 'the server ends' }).toBe(false)
  expect(await isOpen(port)).toBe(false)
}

const bar = (page: Page): Locator => page.getByTestId('processes')
const name = (page: Page): Locator => page.getByTestId('processes-name')
const stopButton = (page: Page): Locator => page.getByTestId('processes-stop')
const list = (page: Page): Locator => page.getByTestId('process-popover')
const rows = (page: Page): Locator => list(page).getByTestId('process-row')
const openList = (page: Page): Promise<void> => page.getByTestId('processes-open').click()
const terminalPane = (page: Page): Locator =>
  page.getByTestId('terminal-pane').filter({ visible: true })

/** Types a command into the shell of the project in front. */
async function enter(page: Page, command: string): Promise<void> {
  await expect(terminalPane(page).getByRole('tab', { name: 'zsh', exact: true })).toBeVisible()
  await terminalPane(page).locator('.xterm').filter({ visible: true }).click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}
const node = `'${process.execPath}'`

test('shows what runs in a terminal, and stops it with one click', async ({ endurance }) => {
  const { page, errors } = endurance
  const [folder = ''] = await endurance.openProjects('weather')
  writeFileSync(join(folder, 'server.cjs'), server)

  // Nothing but a symbol, and no button that would stop anything.
  await expect(bar(page)).toBeVisible()
  await expect(stopButton(page)).toBeHidden()
  await expect(page.getByTestId('processes-open')).toHaveAccessibleName('Gerade läuft nichts')

  await enter(page, `${node} server.cjs one`)
  const one = await serverOf(folder, 'one')
  await expect(name(page)).toHaveText('server.cjs one')

  // The list says where it comes from, and its port opens in the browser.
  await openList(page)
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('Terminal „zsh“')
  await endurance.app.evaluate(() => {
    const opened: string[] = []
    Object.assign(globalThis, { openedUrls: opened, testOpenExternal: (url: string) => opened.push(url) })
  })
  await rows(page).getByRole('button', { name: `localhost:${one.port}` }).click()
  await expect
    .poll(() => endurance.app.evaluate(() => (globalThis as unknown as { openedUrls: string[] }).openedUrls))
    .toEqual([`http://localhost:${one.port}`])
  await page.keyboard.press('Escape')
  await expect(list(page)).toBeHidden()
  await expect(page.getByTestId('processes-open')).toBeFocused()

  await expect(stopButton(page)).toHaveAccessibleName('„server.cjs one“ stoppen')
  await stopButton(page).click()
  await isGone(one)
  await expect(page.getByTestId('processes-open')).toHaveAccessibleName('Gerade läuft nichts')
  // The focus stays with the item, and the terminal is still there.
  await expect(page.getByTestId('processes-open')).toBeFocused()
  await expect(terminalPane(page).getByRole('tab', { name: 'zsh', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('stops a script of a package.json, whose server is a process below it', async ({ endurance }) => {
  const { page, errors } = endurance
  const [folder = ''] = await endurance.openProjects('weather')
  writeFileSync(join(folder, 'server.cjs'), server)
  writeFileSync(join(folder, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({ name: 'weather', scripts: { dev: `${node} server.cjs dev` } }, null, 2),
  )
  await page.getByTestId('area-files').getByRole('treeitem', { name: /^package\.json/ }).click()
  await page.getByLabel('Script dev ausführen').click()
  const dev = await serverOf(folder, 'dev')
  await expect(name(page)).toHaveText('pnpm dev')

  // Again, in the same tab.
  await openList(page)
  await list(page).getByRole('button', { name: '„pnpm dev“ neu starten' }).click()
  await expect.poll(async () => (await serverOf(folder, 'dev')).pid, { message: 'another server' }).not.toBe(dev.pid)
  await isGone(dev)
  const again = await serverOf(folder, 'dev')
  await expect(terminalPane(page).getByRole('tab', { name: /^dev/, includeHidden: true })).toHaveCount(1)

  await list(page).getByRole('button', { name: '„pnpm dev“ stoppen' }).click()
  await isGone(again)
  await expect(list(page)).toContainText('Gerade läuft nichts.')
  expect(errors).toEqual([])
})

test('offers the hard way for what does not react, and jumps to it from another project', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [weather = ''] = await endurance.openProjects('weather')
  writeFileSync(join(weather, 'server.cjs'), server)
  await enter(page, `${node} server.cjs deaf stubborn`)
  const deaf = await serverOf(weather, 'deaf')
  await expect(name(page)).toBeVisible()

  await endurance.openProjects('music')
  // Out of sight: a number, and nothing that a click could stop by mistake.
  await expect(page.getByTestId('processes-count')).toHaveText('1')
  await expect(name(page)).toBeHidden()
  await expect(stopButton(page)).toBeHidden()

  await openList(page)
  await rows(page).getByRole('button', { name: 'server.cjs deaf stubborn', exact: true }).click()
  await expect(list(page)).toBeHidden()
  await expect(projectTab(page, 'weather')).toHaveAttribute('aria-selected', 'true')
  await expect(terminalPane(page).locator('.xterm').filter({ visible: true }).locator('textarea')).toBeFocused()

  await openList(page)
  await rows(page).getByRole('button', { name: '„server.cjs deaf stubborn“ stoppen' }).click()
  await expect(rows(page)).toContainText('wird beendet …')
  expect(isAlive(deaf.pid)).toBe(true)
  await rows(page).getByRole('button', { name: '„server.cjs deaf stubborn“ sofort beenden' }).click()
  await isGone(deaf)
  expect(errors).toEqual([])
})

test('asks before it stops everything', async ({ endurance }) => {
  const { page, app, errors } = endurance
  const [weather = ''] = await endurance.openProjects('weather')
  writeFileSync(join(weather, 'server.cjs'), server)
  await enter(page, `${node} server.cjs one`)
  const one = await serverOf(weather, 'one')
  const [music = ''] = await endurance.openProjects('music')
  writeFileSync(join(music, 'server.cjs'), server)
  await enter(page, `${node} server.cjs two`)
  const two = await serverOf(music, 'two')
  await expect(name(page)).toHaveText('server.cjs two')
  await expect(bar(page)).toContainText('+1')

  await openList(page)
  await expect(rows(page)).toHaveCount(2)
  // The project in front comes first.
  await expect(list(page).getByRole('heading', { level: 3 }).first()).toContainText('music')

  await answerQuestions(app, keep)
  await list(page).getByRole('button', { name: 'Alle stoppen' }).click()
  await expect.poll(() => questions(app)).toEqual([
    ['Diese 2 Prozesse stoppen?', '„server.cjs one“ (weather)\n„server.cjs two“ (music)'],
  ])
  expect(isAlive(one.pid) && isAlive(two.pid)).toBe(true)

  await answerQuestions(app, proceed)
  await list(page).getByRole('button', { name: 'Alle stoppen' }).click()
  await isGone(one)
  await isGone(two)
  await expect(list(page)).toContainText('Gerade läuft nichts.')
  expect(errors).toEqual([])
})

test('shrinks to the symbol and a number before the project tabs scroll', async ({ endurance }) => {
  const { page } = endurance
  const names = Array.from({ length: 9 }, (_, index) => `project-number-${index + 1}`)
  const folders = await endurance.openProjects(...names)
  writeFileSync(join(folders[0] ?? '', 'server.cjs'), server)
  await projectTab(page, names[0] ?? '').click()
  await enter(page, `${node} server.cjs one`)
  await expect(page.getByTestId('processes-count')).toHaveText('1')
  await expect(page.getByTestId('processes-count')).toBeVisible()
  await expect(name(page)).toBeHidden()
  const box = await bar(page).boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(30)
  expect(box?.width ?? 0).toBeLessThanOrEqual(60)
})

claudeTest('shows and stops what Claude has started, and never its MCP servers', async ({ claudes }) => {
  const { page, tempDir, errors } = claudes
  const [folder, start] = await openSession(claudes)
  writeFileSync(join(folder, 'server.cjs'), server)

  await fakeDoes(tempDir, start.pid, { server: ['server.cjs', 'mcp'] })
  const mcp = await serverOf(folder, 'mcp')
  await fakeDoes(tempDir, start.pid, { command: `${process.execPath} server.cjs dev` })
  const dev = await serverOf(folder, 'dev')

  // At once, because it has opened a port.
  await claudeExpect(name(page)).toHaveText('server.cjs dev')
  await openList(page)
  await claudeExpect(rows(page)).toHaveCount(1)
  await claudeExpect(rows(page)).toContainText('Claude „Sitzung 1“')

  await rows(page).getByRole('button', { name: '„server.cjs dev“ stoppen' }).click()
  await isGone(dev)
  await claudeExpect(list(page)).toContainText('Gerade läuft nichts.')
  expect(isAlive(mcp.pid)).toBe(true)
  expect(isAlive(start.pid)).toBe(true)
  await page.keyboard.press('Escape')
  await claudeExpect(shownSession(page)).toBeVisible()
  expect(errors).toEqual([])
})
