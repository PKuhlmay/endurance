import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { join } from 'node:path'
import { expect, launchApp, test, type Endurance } from './harness'
import { shortcut } from './platform'

/** For the git of these tests and of the app under test: not the configuration of this Mac. */
const isolatedGit = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
let previousEnv: NodeJS.ProcessEnv

test.beforeAll(() => {
  previousEnv = process.env
  process.env = { ...previousEnv, ...isolatedGit }
})
test.afterAll(() => {
  process.env = previousEnv
})

function git(cwd: string, ...args: string[]): string {
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid']
  return execFileSync('git', [...identity, ...args], {
    cwd,
    env: { ...process.env, ...isolatedGit },
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim()
}

function repository(endurance: Endurance, name: string, branch = 'main'): string {
  const folder = endurance.createFolder(name)
  git(folder, 'init', '--quiet', `--initial-branch=${branch}`)
  return folder
}

const startScreen = (page: Page): Locator => page.getByTestId('start-screen')
const list = (page: Page): Locator =>
  page.getByRole('listbox', { name: 'Zuletzt geöffnete Projekte' })
const rows = (page: Page): Locator => list(page).getByRole('option')
const row = (page: Page, name: string): Locator =>
  rows(page).filter({ has: page.getByText(name, { exact: true }) })
const rowNames = (page: Page): Promise<string[]> =>
  list(page).getByTestId('recent-name').allInnerTexts()
const search = (page: Page): Locator =>
  page.getByRole('searchbox', { name: 'Projekte durchsuchen' })
const openAsTabs = (page: Page): Locator => page.getByRole('button', { name: 'Als Tabs öffnen' })
/** The project tabs. The terminals of the project in front have tabs of their own. */
const projectTabs = (page: Page): Locator =>
  page.getByRole('tablist', { name: 'Offene Projekte' })
const tab = (page: Page, name: string): Locator =>
  projectTabs(page).getByRole('tab', { name, exact: true })
const tabNames = (page: Page): Promise<string[]> => projectTabs(page).getByRole('tab').allInnerTexts()
const chooserButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Projektauswahl anzeigen' })
const chooser = (page: Page): Locator => page.getByRole('dialog', { name: 'Projektauswahl' })

async function closeAllTabs(page: Page): Promise<void> {
  for (const name of await tabNames(page)) {
    await page.getByTitle(`${name} schließen`).click()
    await expect(tab(page, name)).toHaveCount(0)
  }
  await expect(startScreen(page)).toBeVisible()
}

/** Three projects that were open, latest first in the list: photos, cash, weather. */
async function threeRecentProjects(endurance: Endurance): Promise<string[]> {
  repository(endurance, 'weather')
  repository(endurance, 'cash', 'feature/export')
  const folders = await endurance.openProjects('weather', 'cash', 'photos')
  await closeAllTabs(endurance.page)
  await expect(rows(endurance.page)).toHaveCount(3)
  return folders
}

/** Quits the app of the fixture and starts it again with the same data folder. */
async function restart(
  endurance: Endurance,
  whileQuit: () => void = () => {},
): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> {
  await endurance.app.close()
  whileQuit()
  const { app, page } = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  return { app, page, errors }
}

test('starts with an empty list of recent projects', async ({ endurance }) => {
  const { page, errors } = endurance

  await expect(startScreen(page).getByRole('heading', { name: 'Projekt öffnen' })).toBeVisible()
  await expect(startScreen(page)).toContainText('Noch keine zuletzt geöffneten Projekte.')
  await expect(search(page)).toBeFocused()
  await expect(openAsTabs(page)).toHaveCount(0)
  await expect(page.locator('[data-notice]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('lists the recent projects with path, branch and time, the latest first', async ({
  endurance,
}) => {
  const { page, errors } = endurance

  const [weather = '', cash = '', photos = ''] = await threeRecentProjects(endurance)

  expect(await rowNames(page)).toEqual(['photos', 'cash', 'weather'])
  await expect(row(page, 'weather')).toContainText(weather)
  await expect(row(page, 'weather')).toContainText('main · gerade eben')
  await expect(row(page, 'cash')).toContainText(cash)
  await expect(row(page, 'cash')).toContainText('feature/export · gerade eben')
  // Without Git there is no branch, and no separator in front of the time.
  await expect(row(page, 'photos')).toContainText(photos)
  await expect(row(page, 'photos').getByTestId('recent-meta')).toHaveText('gerade eben')
  await expect(startScreen(page)).toContainText(shortcut('Mehrere auswählen: ⌘-Klick'))
  expect(errors).toEqual([])
})

test('searches the recent projects by name and path', async ({ endurance }) => {
  const { page } = endurance
  await threeRecentProjects(endurance)

  await search(page).fill('CAS')
  await expect.poll(() => rowNames(page)).toEqual(['cash'])

  await search(page).fill('projects/wea')
  await expect.poll(() => rowNames(page)).toEqual(['weather'])

  await search(page).fill('nothing-like-this')
  await expect(rows(page)).toHaveCount(0)
  await expect(startScreen(page)).toContainText('Keine Treffer.')

  await search(page).fill('')
  await expect(rows(page)).toHaveCount(3)
})

test('opens several with ⌘-click as tabs, in the order of the list', async ({ endurance }) => {
  const { page, errors } = endurance
  await threeRecentProjects(endurance)
  await expect(openAsTabs(page)).toBeDisabled()
  await expect(startScreen(page)).toContainText('Kein Projekt ausgewählt')

  await row(page, 'weather').click()
  await expect(startScreen(page)).toContainText('1 Projekt ausgewählt')
  await row(page, 'cash').click()
  // A click without ⌘ selects only that one.
  await expect(row(page, 'weather')).toHaveAttribute('aria-selected', 'false')
  await row(page, 'photos').click({ modifiers: ['ControlOrMeta'] })
  await row(page, 'weather').click({ modifiers: ['ControlOrMeta'] })
  await row(page, 'weather').click({ modifiers: ['ControlOrMeta'] })
  await expect(startScreen(page)).toContainText('2 Projekte ausgewählt')
  await expect(row(page, 'cash')).toHaveAttribute('aria-selected', 'true')
  await expect(row(page, 'photos')).toHaveAttribute('aria-selected', 'true')
  await expect(row(page, 'weather')).toHaveAttribute('aria-selected', 'false')
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(0)

  await openAsTabs(page).click()

  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  expect(await tabNames(page)).toEqual(['photos', 'cash'])
  await expect(projectTabs(page).getByRole('tab', { selected: true })).toHaveText('photos')
  await expect(startScreen(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('keeps the selection while searching', async ({ endurance }) => {
  const { page } = endurance
  await threeRecentProjects(endurance)

  await search(page).fill('weather')
  await row(page, 'weather').click()
  await search(page).fill('cash')
  await row(page, 'cash').click({ modifiers: ['ControlOrMeta'] })

  await expect(startScreen(page)).toContainText('2 Projekte ausgewählt')
  await openAsTabs(page).click()
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  expect(await tabNames(page)).toEqual(['cash', 'weather'])
})

test('opens one with a double click, or with Return from the search', async ({ endurance }) => {
  const { page } = endurance
  await threeRecentProjects(endurance)

  await row(page, 'weather').dblclick()
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(1)
  await expect(tab(page, 'weather')).toBeVisible()
  await closeAllTabs(page)

  await search(page).fill('cas')
  await search(page).press('Enter')

  await expect(tab(page, 'cash')).toBeVisible()
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(1)
})

test('works the list with the keyboard', async ({ endurance }) => {
  const { page, errors } = endurance
  await threeRecentProjects(endurance)

  await search(page).press('ArrowDown')
  await expect(row(page, 'photos')).toBeFocused()
  await expect(row(page, 'photos')).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'weather')).toBeFocused()
  await page.keyboard.press('Space')
  await page.keyboard.press('Home')
  await expect(row(page, 'photos')).toBeFocused()
  await page.keyboard.press('End')
  await expect(row(page, 'weather')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(row(page, 'cash')).toBeFocused()
  await expect(startScreen(page)).toContainText('2 Projekte ausgewählt')
  // One stop in the tab order for the whole list.
  await expect(list(page).locator('[tabindex="0"]')).toHaveCount(1)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')

  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  expect(await tabNames(page)).toEqual(['photos', 'weather'])
  expect(errors).toEqual([])
})

test('keeps the list across restarts and opens from it without a dialog', async ({ endurance }) => {
  await threeRecentProjects(endurance)

  const { app, page, errors } = await restart(endurance)
  try {
    await expect(rows(page)).toHaveCount(3)
    expect(await rowNames(page)).toEqual(['photos', 'cash', 'weather'])
    await expect(row(page, 'cash')).toContainText('feature/export · ')

    await row(page, 'cash').dblclick()

    await expect(tab(page, 'cash')).toBeVisible()
    await expect(page.locator('[data-notice]')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('starts with an empty list when the file is broken', async ({ endurance }) => {
  await endurance.openProjects('weather')
  const file = join(endurance.userData, 'recent-projects.json')
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ projects: [{}] })
  // Otherwise the next start would open the project again, and not show the list.
  await closeAllTabs(endurance.page)

  const { app, page, errors } = await restart(endurance, () => writeFileSync(file, '{"proj'))
  try {
    await expect(startScreen(page)).toContainText('Noch keine zuletzt geöffneten Projekte.')
    await expect(page.locator('[data-notice]')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('sets a folder that is gone apart, and removes it on request', async ({ endurance }) => {
  const { page, errors } = endurance
  const [weather = ''] = await endurance.openProjects('weather', 'cash')
  rmSync(weather, { recursive: true })

  await closeAllTabs(page)

  const gone = startScreen(page).getByRole('list', { name: 'Nicht mehr vorhanden' })
  await expect(gone.getByRole('listitem')).toHaveCount(1)
  await expect(gone).toContainText(weather)
  expect(await rowNames(page)).toEqual(['cash'])

  await gone.getByRole('button', { name: 'weather aus der Liste entfernen' }).click()

  await expect(gone).toHaveCount(0)
  expect(await rowNames(page)).toEqual(['cash'])
  expect(readFileSync(join(endurance.userData, 'recent-projects.json'), 'utf8')).not.toContain(
    weather,
  )
  expect(errors).toEqual([])
})

test('says so when a folder vanishes after the list was shown', async ({ endurance }) => {
  const { page } = endurance
  const [weather = ''] = await threeRecentProjects(endurance)
  rmSync(weather, { recursive: true })

  await row(page, 'weather').dblclick()

  await expect(page.locator('[data-notice]')).toContainText(
    `Ordner konnte nicht geöffnet werden: ${weather}. Es gibt ihn nicht mehr.`,
  )
  await expect(rows(page)).toHaveCount(2)
  await expect(startScreen(page).getByRole('list', { name: 'Nicht mehr vorhanden' })).toContainText(
    weather,
  )
  await expect(openAsTabs(page)).toBeDisabled()
})

test('is reachable with projects open, over the workbench that stays', async ({ endurance }) => {
  const { page, errors, openProjects } = endurance
  await openProjects('weather', 'cash')
  await page.getByTitle('cash schließen').click()
  // Stand-in for what a view builds up and must not lose.
  const view = page.getByTestId('area-files').locator('[data-project-id]')
  await view.evaluate((element) => element.setAttribute('data-marker', 'kept'))

  await expect(chooserButton(page)).toBeVisible()
  await chooserButton(page).click()

  await expect(chooser(page)).toBeVisible()
  await expect(search(page)).toBeFocused()
  await expect.poll(() => rowNames(page)).toEqual(['cash', 'weather'])
  // Nothing behind it can be reached.
  await expect(tab(page, 'weather')).toHaveCount(1)
  expect(
    await tab(page, 'weather').evaluate((element) => {
      element.focus()
      return document.activeElement === element
    }),
  ).toBe(false)

  await page.keyboard.press('Escape')
  await expect(chooser(page)).toHaveCount(0)

  await chooserButton(page).click()
  await chooser(page).getByRole('button', { name: 'Zurück zu den Projekten' }).click()
  await expect(chooser(page)).toHaveCount(0)

  await chooserButton(page).click()
  await row(page, 'cash').dblclick()

  await expect(chooser(page)).toHaveCount(0)
  expect(await tabNames(page)).toEqual(['weather', 'cash'])
  await expect(projectTabs(page).getByRole('tab', { selected: true })).toHaveText('cash')
  await expect(page.getByTestId('area-files').locator('[data-marker="kept"]')).toHaveCount(1)

  // An open project: its tab comes to the front, also if that changes nothing.
  await chooserButton(page).click()
  await row(page, 'cash').dblclick()
  await expect(chooser(page)).toHaveCount(0)
  await chooserButton(page).click()
  await row(page, 'weather').dblclick()
  await expect(chooser(page)).toHaveCount(0)
  await expect(projectTabs(page).getByRole('tab', { selected: true })).toHaveText('weather')
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(2)
  expect(errors).toEqual([])
})

test('closes the project selection after "Ordner öffnen …", unless cancelled', async ({
  endurance,
}) => {
  const { page, createFolder, chooseInDialog, dialogRequests, openProjects } = endurance
  await openProjects('weather')
  await expect(chooserButton(page)).toBeVisible()
  await chooserButton(page).click()
  await chooseInDialog([])
  const open = chooser(page).getByRole('button', { name: 'Ordner öffnen …' })

  await open.click()
  await expect.poll(async () => (await dialogRequests()).length).toBe(2)
  await expect(chooser(page)).toBeVisible()

  // The folder that is open already changes no tab, and still closes the selection.
  await chooseInDialog([createFolder('weather')])
  await open.click()
  await expect(chooser(page)).toHaveCount(0)
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(1)
})

test('lets the page remove entries, but not add any', async ({ endurance }) => {
  const { page, createFolder, openProjects } = endurance
  await openProjects('weather')
  const never = createFolder('never-opened')

  const result = await page.evaluate(async (folder) => {
    await window.endurance.start.removeRecent(folder)
    const opened = await window.endurance.projects.openPath(folder).then(
      () => 'opened',
      () => 'refused',
    )
    return {
      opened,
      recent: (await window.endurance.start.listRecent()).map((each) => each.name),
      channels: Object.keys(window.endurance.start).sort(),
    }
  }, never)

  expect(result).toEqual({
    opened: 'refused',
    recent: ['weather'],
    channels: [
      'cancelClone',
      'chooseCloneFolder',
      'clone',
      'createProject',
      'listRecent',
      'onCloneProgress',
      'recentBranches',
      'removeRecent',
    ],
  })
})

const cloneButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Aus Git klonen …' })
const cloneDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Aus Git klonen' })
const field = (page: Page, name: 'Adresse' | 'Ordnername'): Locator =>
  cloneDialog(page).getByRole('textbox', { name })
const chooseDestination = (page: Page): Locator =>
  cloneDialog(page).getByRole('button', { name: 'Zielordner auswählen' })
const submitClone = (page: Page): Locator =>
  cloneDialog(page).getByRole('button', { name: 'Klonen', exact: true })
const cloneError = (page: Page): Locator => cloneDialog(page).locator('[data-notice]')

/** A bare repository with one commit, as something to clone without a network. */
function bareRepository(endurance: Endurance): string {
  const source = repository(endurance, 'source')
  writeFileSync(join(source, 'readme.txt'), 'hello\n')
  git(source, 'add', '.')
  git(source, 'commit', '--quiet', '-m', 'first')
  const bare = join(endurance.tempDir, 'app.git')
  git(endurance.tempDir, 'clone', '--quiet', '--bare', source, bare)
  return bare
}

/** Opens the clone dialog and fills it in, with `parent` chosen in the native dialog. */
async function fillCloneDialog(
  endurance: Endurance,
  address: string,
  parent: string,
): Promise<void> {
  const { page, chooseInDialog } = endurance
  await expect(cloneButton(page)).toBeVisible()
  await cloneButton(page).click()
  await field(page, 'Adresse').fill(address)
  await chooseInDialog([parent])
  await chooseDestination(page).click()
  await expect(cloneDialog(page).getByTestId('clone-destination')).toHaveText(parent)
}

/** A server on this Mac that takes requests and never answers, so a clone hangs. */
async function silentServer(): Promise<{
  address: string
  connections: () => number
  close: () => Promise<void>
}> {
  const sockets = new Set<Socket>()
  const server = createServer(() => {})
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    address: `http://127.0.0.1:${port}/app.git`,
    connections: () => sockets.size,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  }
}

test('clones a repository into a chosen folder and opens it as a tab', async ({ endurance }) => {
  const { page, errors, createFolder, dialogRequests } = endurance
  const bare = bareRepository(endurance)
  const parent = createFolder('clones')
  await expect(cloneButton(page)).toBeVisible()
  await cloneButton(page).click()
  await expect(field(page, 'Adresse')).toBeFocused()
  await expect(submitClone(page)).toBeDisabled()
  await cloneDialog(page).getByRole('button', { name: 'Abbrechen' }).click()
  await expect(cloneDialog(page)).toHaveCount(0)

  await fillCloneDialog(endurance, bare, parent)

  await expect(field(page, 'Ordnername')).toHaveValue('app')
  await expect(cloneDialog(page)).toContainText(`Wird angelegt: ${parent}/app`)
  const requests = await dialogRequests()
  expect(requests.at(-1)?.properties).toEqual(['openDirectory', 'createDirectory'])
  expect(requests.at(-1)?.defaultPath).toBeUndefined()

  await submitClone(page).click()

  await expect(tab(page, 'app')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'app')).toHaveAttribute('title', join(parent, 'app'))
  await expect(cloneDialog(page)).toHaveCount(0)
  expect(readFileSync(join(parent, 'app', 'readme.txt'), 'utf8')).toBe('hello\n')
  expect(readdirSync(parent)).toEqual(['app'])
  await closeAllTabs(page)
  await expect(row(page, 'app')).toContainText('main · gerade eben')
  expect(errors).toEqual([])
})

test("shows git's message when a clone fails, and keeps what was filled in", async ({
  endurance,
}) => {
  const { page, tempDir, createFolder, dialogRequests } = endurance
  const bare = bareRepository(endurance)
  const parent = createFolder('clones')
  const missing = join(tempDir, 'no-such.git')
  await fillCloneDialog(endurance, missing, parent)

  await submitClone(page).click()

  await expect(cloneError(page)).toContainText('Klonen fehlgeschlagen.')
  await expect(cloneError(page)).toContainText(missing)
  await expect(field(page, 'Adresse')).toHaveValue(missing)
  expect(readdirSync(parent)).toEqual([])
  // IDE-195: the field that the error is about is tied to it.
  await expect(field(page, 'Adresse')).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'Adresse')).toHaveAccessibleDescription(/Klonen fehlgeschlagen\./)

  // The folder name follows the address, until the user changes it.
  await field(page, 'Adresse').fill(bare)
  await expect(field(page, 'Ordnername')).toHaveValue('app')
  await field(page, 'Ordnername').fill('mine')
  await field(page, 'Adresse').fill(`${bare}/`)
  await expect(field(page, 'Ordnername')).toHaveValue('mine')
  await field(page, 'Ordnername').press('Enter')

  await expect(tab(page, 'mine')).toBeVisible()
  expect(await dialogRequests()).toHaveLength(1)
})

test('refuses a dangerous address, and a folder that is not empty', async ({ endurance }) => {
  const { page, tempDir, createFolder } = endurance
  const bare = bareRepository(endurance)
  const parent = createFolder('clones')
  const mine = join(createFolder('clones/app'), 'mine.txt')
  writeFileSync(mine, 'keep')
  const marker = join(tempDir, 'helper-ran')
  await fillCloneDialog(endurance, `ext::touch ${marker}`, parent)
  await field(page, 'Ordnername').fill('other')

  await submitClone(page).click()

  await expect(cloneError(page)).toContainText('„::“')
  expect(existsSync(marker)).toBe(false)

  await field(page, 'Adresse').fill(bare)
  await field(page, 'Ordnername').fill('app')
  await submitClone(page).click()

  await expect(cloneError(page)).toContainText('kein leerer Ordner')
  expect(readdirSync(join(parent, 'app'))).toEqual(['mine.txt'])
  expect(readFileSync(mine, 'utf8')).toBe('keep')
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(0)
})

test('shows that a clone is running, and cancels it', async ({ endurance }) => {
  const { app, page, errors, createFolder } = endurance
  const parent = createFolder('clones')
  const server = await silentServer()
  try {
    await fillCloneDialog(endurance, server.address, parent)

    await submitClone(page).click()

    const status = cloneDialog(page).getByTestId('clone-status')
    await expect(status).toContainText('Verbindung wird aufgebaut …')
    await expect(page.getByTestId('live-polite')).toHaveText('Verbindung wird aufgebaut …')
    await expect(submitClone(page)).toBeDisabled()
    await expect(chooseDestination(page)).toBeDisabled()
    await expect(field(page, 'Adresse')).not.toBeEditable()
    await expect.poll(server.connections).toBeGreaterThan(0)
    expect(readdirSync(parent)).toHaveLength(1)

    // What git reports, as the main process passes it on.
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.webContents.send('start:clone-progress', {
        phase: 'Objekte werden empfangen',
        percent: 45,
      }),
    )
    await expect(status).toContainText('Objekte werden empfangen · 45 %')
    await expect(cloneDialog(page).getByRole('progressbar')).toHaveAttribute('value', '45')
    // The percent is shown but not said again.
    await expect(page.getByTestId('live-polite')).not.toContainText('45')

    await cloneDialog(page).getByRole('button', { name: 'Klonen abbrechen' }).click()

    await expect(status).toHaveText('')
    await expect(page.getByTestId('live-polite')).toHaveText('Das Klonen wurde abgebrochen.')
    await expect(submitClone(page)).toBeEnabled()
    await expect(cloneError(page)).toHaveCount(0)
    await expect.poll(server.connections).toBe(0)
    expect(readdirSync(parent)).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

// IDE-192: Escape does not end a running clone without a question.
test('asks before Escape ends a running clone', async ({ endurance }) => {
  const { page, createFolder } = endurance
  const parent = createFolder('clones')
  const server = await silentServer()
  try {
    await fillCloneDialog(endurance, server.address, parent)
    await submitClone(page).click()
    await expect.poll(server.connections).toBeGreaterThan(0)

    await page.keyboard.press('Escape')

    const question = cloneDialog(page).getByTestId('clone-abort-question')
    await expect(question).toContainText('Wirklich abbrechen?')
    await expect(cloneDialog(page).getByRole('button', { name: 'Weiter klonen' })).toBeFocused()
    expect(server.connections(), 'the clone goes on').toBeGreaterThan(0)

    await cloneDialog(page).getByRole('button', { name: 'Weiter klonen' }).click()
    await expect(question).toHaveCount(0)
    expect(server.connections(), 'still going on').toBeGreaterThan(0)

    await page.keyboard.press('Escape')
    await cloneDialog(page).getByRole('button', { name: 'Ja, abbrechen' }).click()

    await expect(cloneDialog(page)).toBeVisible()
    await expect.poll(server.connections).toBe(0)
    await expect.poll(() => readdirSync(parent)).toEqual([])
    await expect(question).toHaveCount(0)
  } finally {
    await server.close()
  }
})

test('leaves nothing behind when the app quits during a clone', async ({ endurance }) => {
  const { app, page, createFolder } = endurance
  const parent = createFolder('clones')
  const server = await silentServer()
  try {
    await fillCloneDialog(endurance, server.address, parent)
    await submitClone(page).click()
    await expect.poll(server.connections).toBeGreaterThan(0)
    expect(readdirSync(parent)).toHaveLength(1)

    await app.close()

    expect(readdirSync(parent)).toEqual([])
    await expect.poll(server.connections).toBe(0)
  } finally {
    await server.close()
  }
})

test('clones from the project selection over the workbench', async ({ endurance }) => {
  const { page, errors, createFolder, openProjects } = endurance
  const bare = bareRepository(endurance)
  const parent = createFolder('clones')
  await openProjects('weather')
  await chooserButton(page).click()
  await fillCloneDialog(endurance, bare, parent)

  // Escape closes the dialog on top only.
  await page.keyboard.press('Escape')
  await expect(cloneDialog(page)).toHaveCount(0)
  await expect(chooser(page)).toBeVisible()

  await fillCloneDialog(endurance, bare, parent)
  await submitClone(page).click()

  await expect(tab(page, 'app')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await tabNames(page)).toEqual(['weather', 'app'])
  expect(errors).toEqual([])
})

declare global {
  // In the main process of the app under test.
  var saveDialogRequests: Electron.SaveDialogOptions[] | undefined
}

/** Sets what the user "names" in the save dialog from now on; null cancels. */
async function nameInSaveDialog(app: ElectronApplication, path: string | null): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    globalThis.saveDialogRequests ??= []
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      globalThis.saveDialogRequests?.push(args.at(-1) as Electron.SaveDialogOptions)
      return { canceled: chosen === null, filePath: chosen ?? '' }
    }) as typeof dialog.showSaveDialog
  }, path)
}
const saveRequests = (app: ElectronApplication): Promise<Electron.SaveDialogOptions[]> =>
  app.evaluate(() => globalThis.saveDialogRequests ?? [])
const newProjectButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Neues Projekt anlegen …' })

test('creates an empty project with a Git repository and opens it', async ({ endurance }) => {
  const { app, page, errors, createFolder } = endurance
  const parent = createFolder('made')
  const target = join(parent, 'new-app')
  await nameInSaveDialog(app, target)
  await expect(newProjectButton(page)).toBeVisible()

  await newProjectButton(page).click()

  await expect(tab(page, 'new-app')).toHaveAttribute('aria-selected', 'true')
  expect(readdirSync(target)).toEqual(['.git'])
  expect(git(target, 'rev-parse', '--show-toplevel')).toBe(target)
  const [request] = await saveRequests(app)
  expect(request).toMatchObject({ buttonLabel: 'Anlegen', nameFieldLabel: 'Projektname:' })
  expect(request?.defaultPath).toBeUndefined()
  await closeAllTabs(page)
  await expect(row(page, 'new-app')).toBeVisible()
  expect(errors).toEqual([])
})

test('creates nothing when the dialog is cancelled or the folder is in use', async ({
  endurance,
}) => {
  const { app, page, createFolder, openProjects } = endurance
  const full = createFolder('full')
  writeFileSync(join(full, 'mine.txt'), 'keep')
  await nameInSaveDialog(app, null)
  await expect(newProjectButton(page)).toBeVisible()
  await newProjectButton(page).click()
  await expect.poll(async () => (await saveRequests(app)).length).toBe(1)
  await expect(page.locator('[data-notice]')).toHaveCount(0)

  await nameInSaveDialog(app, full)
  await newProjectButton(page).click()

  await expect(page.locator('[data-notice]')).toContainText('kein leerer Ordner')
  expect(readdirSync(full)).toEqual(['mine.txt'])
  await expect(projectTabs(page).getByRole('tab')).toHaveCount(0)

  // The message belongs to that try: it is gone when the screen is shown again.
  await openProjects('weather')
  await chooserButton(page).click()
  await expect(chooser(page)).toBeVisible()
  await expect(chooser(page).locator('[data-notice]')).toHaveCount(0)

  await nameInSaveDialog(app, join(createFolder('made'), 'second'))
  await newProjectButton(page).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await tabNames(page)).toEqual(['weather', 'second'])
})
