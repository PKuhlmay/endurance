import type { ElectronApplication, Locator, Page } from '@playwright/test'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, launchApp, test, type Endurance } from './harness'
import { documentEnd, documentStart } from './platform'

/** A run of the app after the first one, which is the one of the fixture. */
interface Run {
  app: ElectronApplication
  page: Page
  /** Page errors and console errors. */
  errors: string[]
}

/** The runs that a test started itself; closed after it, whatever happened. */
const started: ElectronApplication[] = []
test.afterEach(async () => {
  for (const app of started.splice(0)) await app.close().catch(() => undefined)
})

/** Starts the app again on the same data folder. The one before has to be gone. */
async function launch(endurance: Endurance): Promise<Run> {
  const { app, page } = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  started.push(app)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return { app, page, errors }
}

/** Quits and starts again. `whileQuit` can change the disk in between. */
async function restart(
  endurance: Endurance,
  app: ElectronApplication,
  whileQuit: () => void = () => {},
): Promise<Run> {
  await app.close()
  whileQuit()
  return launch(endurance)
}

function put(root: string, name: string, content: string): void {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

const numbered = (count: number): string =>
  Array.from({ length: count }, (_, index) => `const line${index + 1} = ${index + 1}\n`).join('')

const stateFile = (endurance: Endurance): string => join(endurance.userData, 'state.json')
const stateText = (endurance: Endurance): string =>
  existsSync(stateFile(endurance)) ? readFileSync(stateFile(endurance), 'utf8') : ''

const projectTabs = (page: Page): Locator => page.getByRole('tablist', { name: 'Offene Projekte' })
const projectTab = (page: Page, name: string): Locator =>
  projectTabs(page).getByRole('tab', { name, exact: true })
const fileTabs = (page: Page): Locator => page.getByRole('tablist', { name: 'Offene Dateien' })
const fileTab = (page: Page, name: string): Locator =>
  fileTabs(page).getByRole('tab', { name, exact: true })
const treeRow = (page: Page, name: string): Locator =>
  page.getByRole('tree').getByRole('treeitem', { name, exact: true })
const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
const cursor = (page: Page): Locator => page.getByTestId('cursor-position')
const startScreen = (page: Page): Locator => page.getByTestId('start-screen')
const restoreSwitch = (page: Page): Locator =>
  page.getByRole('checkbox', { name: 'Beim Start die Projekte vom letzten Mal wieder öffnen' })
const separator = (page: Page, name: string): Locator => page.getByRole('separator', { name })

const scrollTop = (page: Page, name: string): Promise<number> =>
  code(page, name).evaluate((element) => element.closest('.cm-scroller')?.scrollTop ?? -1)
const activeLineTop = async (page: Page, name: string): Promise<number> =>
  (await code(page, name).locator('.cm-activeLine').boundingBox())?.y ?? -1

/** Opens a file through the tree and waits until the editor shows it. */
async function openFromTree(page: Page, name: string): Promise<void> {
  await treeRow(page, name).click()
  await expect(code(page, name)).toBeVisible()
}

async function expectTabs(page: Page, names: string[], active: string): Promise<void> {
  await expect(fileTabs(page).getByRole('tab')).toHaveText(names)
  await expect(fileTab(page, active)).toHaveAttribute('aria-selected', 'true')
  await expect(code(page, active)).toBeVisible()
}

const paneNames = [
  'Breite der linken Spalte',
  'Breite der rechten Spalte',
  'Höhe der unteren Fläche',
]
const paneSizes = (page: Page): Promise<(string | null)[]> =>
  Promise.all(paneNames.map((name) => separator(page, name).getAttribute('aria-valuenow')))

const windowBounds = (app: ElectronApplication): Promise<Electron.Rectangle | undefined> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBounds())

/**
 * Moves and resizes the window, which stays hidden. It has to fit the screen: the app puts a
 * window that sticks out back onto it, and a runner's screen is smaller than a Mac's.
 */
const placeWindow = (app: ElectronApplication): Promise<Electron.Rectangle> =>
  app.evaluate(({ BrowserWindow, screen }) => {
    const { x, y, width, height } = screen.getPrimaryDisplay().workArea
    const bounds = {
      x: x + 40,
      y: y + 30,
      // Not below the smallest width of the window (main/window/size.ts).
      width: Math.min(1120, Math.max(960, width - 80)),
      height: Math.min(660, height - 60),
    }
    BrowserWindow.getAllWindows()[0]?.setBounds(bounds)
    return bounds
  })

/** Three projects with files, as a day's work leaves them: "cash" ends up in front. */
async function threeProjects(endurance: Endurance): Promise<string[]> {
  const { page, openProjects } = endurance
  const roots = await openProjects('weather', 'cash', 'photos')
  const [weather = '', cash = '', photos = ''] = roots
  put(weather, 'a.ts', 'a\n')
  put(weather, 'long.ts', numbered(300))
  put(weather, 'z.ts', 'z\n')
  put(cash, 'b.ts', 'b\n')
  put(cash, 'c.ts', 'const c = 3\n')
  put(photos, 'notes.md', '# Notes\n\nOne more line.\n')

  await projectTab(page, 'weather').click()
  for (const name of ['z.ts', 'long.ts', 'a.ts']) await openFromTree(page, name)
  await fileTab(page, 'long.ts').click()
  await code(page, 'long.ts').focus()
  await page.keyboard.press(documentStart)
  for (let step = 0; step < 120; step++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await expect(cursor(page)).toHaveText('Zeile 121, Spalte 20')
  // Further than the cursor needs, so that the two are kept apart.
  await code(page, 'long.ts').evaluate((element) => {
    const scroller = element.closest('.cm-scroller')
    if (scroller) scroller.scrollTop += 137
  })

  await projectTab(page, 'photos').click()
  await openFromTree(page, 'notes.md')
  await code(page, 'notes.md').focus()
  await page.keyboard.press(documentEnd)
  await expect(cursor(page)).toHaveText('Zeile 4, Spalte 1')

  await projectTab(page, 'cash').click()
  await openFromTree(page, 'c.ts')
  await openFromTree(page, 'b.ts')
  await fileTab(page, 'c.ts').click()
  await code(page, 'c.ts').focus()
  await page.keyboard.press(documentStart)
  for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowRight')
  await expect(cursor(page)).toHaveText('Zeile 1, Spalte 7')
  return roots
}

test('loses nothing across restarts with three open projects', async ({ endurance }) => {
  await threeProjects(endurance)
  const first = endurance
  const bounds = await placeWindow(first.app)
  await expect.poll(() => first.page.evaluate(() => window.innerWidth)).toBe(bounds.width)

  await projectTab(first.page, 'weather').click()
  const scrolled = await scrollTop(first.page, 'long.ts')
  const lineTop = await activeLineTop(first.page, 'long.ts')
  expect(scrolled).toBeGreaterThan(1000)
  await separator(first.page, 'Breite der linken Spalte').press('Shift+ArrowRight')
  await separator(first.page, 'Breite der rechten Spalte').press('ArrowLeft')
  await separator(first.page, 'Höhe der unteren Fläche').press('ArrowDown')
  const sizes = await paneSizes(first.page)
  expect(sizes).not.toEqual(['250', '380', '250'])
  // The last change right before quitting, sooner than a save would happen by itself.
  await projectTab(first.page, 'cash').click()
  expect(first.errors).toEqual([])

  async function expectAsLeft(run: Run): Promise<void> {
    const { app, page, errors } = run
    await expect(projectTabs(page).getByRole('tab')).toHaveText(['weather', 'cash', 'photos'])
    await expect(projectTab(page, 'cash')).toHaveAttribute('aria-selected', 'true')
    await expectTabs(page, ['c.ts', 'b.ts'], 'c.ts')
    await expect(cursor(page)).toHaveText('Zeile 1, Spalte 7')
    expect(await windowBounds(app)).toEqual(bounds)
    expect(await paneSizes(page)).toEqual(sizes)
    expect(
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()),
      // Hidden on a Mac only; elsewhere the screen is a virtual one (main/window/test-run.ts).
    ).toBe(process.platform !== 'darwin')
    expect(errors).toEqual([])
  }

  // The first restart looks at nothing but the project in front, so that the others stay
  // unread. The second one shows that they have not lost anything by that.
  const second = await restart(endurance, first.app)
  await expectAsLeft(second)
  const third = await restart(endurance, second.app)
  await expectAsLeft(third)
  const { page } = third

  await projectTab(page, 'weather').click()
  await expectTabs(page, ['z.ts', 'long.ts', 'a.ts'], 'long.ts')
  await expect(cursor(page)).toHaveText('Zeile 121, Spalte 20')
  await expect.poll(() => scrollTop(page, 'long.ts')).toBe(scrolled)
  expect(await activeLineTop(page, 'long.ts')).toBe(lineTop)
  await fileTab(page, 'z.ts').click()
  await expect(code(page, 'z.ts').locator('.cm-line').first()).toHaveText('z')

  await projectTab(page, 'photos').click()
  await expectTabs(page, ['notes.md'], 'notes.md')
  await expect(cursor(page)).toHaveText('Zeile 4, Spalte 1')

  // And a restart from here keeps the scroll position exactly: it must not creep.
  const fourth = await restart(endurance, third.app)
  await expectTabs(fourth.page, ['notes.md'], 'notes.md')
  await projectTab(fourth.page, 'weather').click()
  await expectTabs(fourth.page, ['z.ts', 'long.ts', 'a.ts'], 'z.ts')
  await fileTab(fourth.page, 'long.ts').click()
  await expect(cursor(fourth.page)).toHaveText('Zeile 121, Spalte 20')
  await expect.poll(() => scrollTop(fourth.page, 'long.ts')).toBe(scrolled)
  expect(fourth.errors).toEqual([])
})

test('keeps which areas of the bottom pane are shown across a restart', async ({ endurance }) => {
  const { page } = endurance
  await endurance.openProjects('weather')
  const rail = page.getByTestId('area-tool-rail')
  await rail.getByRole('button', { name: 'Git-Verlauf', exact: true }).click()
  await expect(page.getByTestId('area-git-log')).toBeHidden()

  const second = await restart(endurance, endurance.app)

  const next = second.page.getByTestId('area-tool-rail')
  await expect(next.getByRole('button', { name: 'Git-Verlauf', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await expect(next.getByRole('button', { name: 'Terminal', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(second.page.getByTestId('area-git-log')).toBeHidden()
  await expect(second.page.getByTestId('area-terminal')).toBeVisible()
  expect(second.errors).toEqual([])
})

test('keeps the unfolded folders and the left view across a reload, a restart and closing the project (IDE-196)', async ({
  endurance,
}) => {
  const { page, app } = endurance
  const [weather = ''] = await endurance.openProjects('weather')
  put(weather, 'src/lib/deep/a.ts', 'a\n')
  put(weather, 'src/main.ts', 'm\n')
  put(weather, 'docs/readme.md', '# r\n')
  put(weather, 'gone/x.ts', 'x\n')
  const tool = (run: Page, name: string): Locator =>
    run.getByTestId('area-tool-rail').getByRole('button', { name, exact: true })
  const seeUnfolded = async (run: Page): Promise<void> => {
    await expect(treeRow(run, 'deep')).toHaveAttribute('aria-expanded', 'true')
    await expect(treeRow(run, 'lib')).toHaveAttribute('aria-expanded', 'true')
    await expect(treeRow(run, 'src')).toHaveAttribute('aria-expanded', 'true')
    await expect(treeRow(run, 'a.ts')).toBeVisible()
    await expect(treeRow(run, 'docs')).toHaveAttribute('aria-expanded', 'false')
  }
  // The tree has to see the new folders, which arrive by the watcher.
  await expect(treeRow(page, 'src')).toBeVisible()
  for (const name of ['src', 'lib', 'deep', 'gone']) await treeRow(page, name).click()
  await seeUnfolded(page)
  await tool(page, 'Suche im Projekt').click()
  await expect(page.getByRole('search', { name: 'Suche im Projekt' })).toBeVisible()

  // A reload of the page: the main process still has what was reported.
  await expect.poll(() => stateText(endurance)).toContain('deep')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.reload())
  await expect(page.getByRole('search', { name: 'Suche im Projekt' })).toBeVisible()
  await tool(page, 'Dateien').click()
  await seeUnfolded(page)
  await tool(page, 'Suche im Projekt').click()

  // A folder that is gone is dropped without a notice, and the file does not mention it again.
  const second = await restart(endurance, app, () => rmSync(join(weather, 'gone'), { recursive: true }))
  await expect(second.page.getByRole('search', { name: 'Suche im Projekt' })).toBeVisible()
  await tool(second.page, 'Dateien').click()
  await seeUnfolded(second.page)
  await expect(second.page.getByText('Nicht wiederhergestellt')).toHaveCount(0)
  await expect.poll(() => stateText(endurance)).not.toContain('gone')

  // Closing the project and opening it again brings the view back as well.
  // Again if need be: while the shell of the terminal starts, the app may ask about a running
  // process, and the harness answers that with "Abbrechen".
  const openFolder = second.page.getByRole('button', { name: 'Ordner öffnen …' })
  await expect(async () => {
    const close = second.page.getByTitle('weather schließen')
    if (await close.isVisible()) await close.click()
    await expect(openFolder).toBeVisible({ timeout: 3000 })
  }).toPass({ timeout: 30_000 })
  await second.app.evaluate((_electron, folder) => {
    globalThis.dialogStub.folders = [folder]
  }, weather)
  await openFolder.click()
  await seeUnfolded(second.page)
  expect(second.errors).toEqual([])
})

test('loses little when the app is killed: it saves while you work', async ({ endurance }) => {
  const { app, page, openProjects } = endurance
  const [weather = ''] = await openProjects('weather', 'cash')
  put(weather, 'a.ts', numbered(40))
  await openFromTree(page, 'a.ts')
  await code(page, 'a.ts').focus()
  await page.keyboard.press(documentEnd)
  await expect(cursor(page)).toHaveText('Zeile 41, Spalte 1')
  await expect.poll(() => stateText(endurance)).toContain('"line": 41')

  // Only this test's own app, without any chance to clean up.
  const gone = app.waitForEvent('close')
  app.process().kill('SIGKILL')
  await gone

  const next = await launch(endurance)
  await expect(projectTabs(next.page).getByRole('tab')).toHaveText(['weather', 'cash'])
  await expectTabs(next.page, ['a.ts'], 'a.ts')
  await expect(cursor(next.page)).toHaveText('Zeile 41, Spalte 1')
  expect(next.errors).toEqual([])
})

test('keeps a change that was made right before quitting', async ({ endurance }) => {
  const { app, page, openProjects } = endurance
  const [weather = ''] = await openProjects('weather')
  put(weather, 'a.ts', numbered(40))
  await openFromTree(page, 'a.ts')
  await code(page, 'a.ts').focus()
  await page.keyboard.press(documentStart)
  await expect.poll(() => stateText(endurance)).toContain('"line": 1,')

  // Changes are reported in bursts (IDE-148): quitting must not wait for the next one.
  await page.keyboard.press(documentEnd)
  const next = await restart(endurance, app)

  await expectTabs(next.page, ['a.ts'], 'a.ts')
  await expect(cursor(next.page)).toHaveText('Zeile 41, Spalte 1')
  expect(next.errors).toEqual([])
})

test('restores nothing while the switch is off, and goes on saving', async ({ endurance }) => {
  const { app, page, openProjects } = endurance
  const [weather = ''] = await openProjects('weather', 'cash')
  put(weather, 'a.ts', 'a\n')
  await openFromTree(page, 'a.ts')
  const normalWidth = await separator(page, 'Breite der linken Spalte').getAttribute(
    'aria-valuenow',
  )
  await separator(page, 'Breite der linken Spalte').press('Shift+ArrowRight')

  // The switch is on the start screen, also while projects are open.
  await page.getByRole('button', { name: 'Projektauswahl anzeigen' }).click()
  await expect(restoreSwitch(page)).toBeChecked()
  await restoreSwitch(page).uncheck()
  await expect.poll(() => stateText(endurance)).toContain('"restoreOnStart": false')

  const second = await restart(endurance, app)
  await expect(startScreen(second.page)).toBeVisible()
  await expect(restoreSwitch(second.page)).not.toBeChecked()
  expect(await second.page.evaluate(() => window.endurance.projects.list())).toEqual([])
  // The list of recent projects works as before.
  const recent = second.page.getByRole('listbox', { name: 'Zuletzt geöffnete Projekte' })
  await recent.getByRole('option').filter({ hasText: 'weather' }).dblclick()
  await expect(projectTabs(second.page).getByRole('tab')).toHaveText(['weather'])
  await expect(fileTabs(second.page)).toHaveCount(0)
  expect(
    await separator(second.page, 'Breite der linken Spalte').getAttribute('aria-valuenow'),
  ).toBe(normalWidth)
  await openFromTree(second.page, 'a.ts')

  await second.page.getByRole('button', { name: 'Projektauswahl anzeigen' }).click()
  await restoreSwitch(second.page).check()

  const third = await restart(endurance, second.app)
  await expect(projectTabs(third.page).getByRole('tab')).toHaveText(['weather'])
  await expectTabs(third.page, ['a.ts'], 'a.ts')
  expect(third.errors).toEqual([])
})

test('skips what is gone and restores the rest', async ({ endurance }) => {
  const [weather = '', cash = ''] = await threeProjects(endurance)

  const next = await restart(endurance, endurance.app, () => {
    rmSync(cash, { recursive: true })
    rmSync(join(weather, 'long.ts'))
  })
  const { page } = next

  await expect(projectTabs(page).getByRole('tab')).toHaveText(['weather', 'photos'])
  // The project to the right of the one that is gone takes its place.
  await expect(projectTab(page, 'photos')).toHaveAttribute('aria-selected', 'true')
  await expectTabs(page, ['notes.md'], 'notes.md')
  const notice = page.getByTestId('state-notice').filter({ hasText: 'Nicht wiederhergestellt' })
  await expect(notice).toContainText(cash)
  await notice.getByRole('button', { name: 'Hinweis ausblenden' }).focus()
  await notice.getByRole('button', { name: 'Hinweis ausblenden' }).press('Enter')
  await expect(notice).toHaveCount(0)
  // The × had the focus; it must not fall to the page (IDE-171).
  await expect
    .poll(() => page.evaluate(() => document.activeElement === document.body))
    .toBe(false)

  await projectTab(page, 'weather').click()
  await expectTabs(page, ['z.ts', 'a.ts'], 'a.ts')
  expect(next.errors).toEqual([])
})

test('starts despite a broken state file, and keeps a copy of it', async ({ endurance }) => {
  await endurance.openProjects('weather')

  const next = await restart(endurance, endurance.app, () =>
    writeFileSync(stateFile(endurance), '{"version": 1, "proj'),
  )

  await expect(startScreen(next.page)).toBeVisible()
  await expect(
    next.page.getByTestId('state-notice').filter({ hasText: 'nicht lesbar' }),
  ).toBeVisible()
  const copies = readdirSync(endurance.userData).filter((name) =>
    name.startsWith('state.unreadable-'),
  )
  expect(copies).toHaveLength(1)
  expect(readFileSync(join(endurance.userData, copies[0] ?? ''), 'utf8')).toBe(
    '{"version": 1, "proj',
  )

  // On the start screen the × leaves the focus on the page of the start screen, not on the body (IDE-171).
  const dismiss = next.page.getByTestId('state-notice').getByRole('button', { name: 'Hinweis ausblenden' })
  await dismiss.focus()
  await dismiss.press('Enter')
  await expect(next.page.getByTestId('state-notice')).toHaveCount(0)
  await expect
    .poll(() => next.page.evaluate(() => document.activeElement === document.body))
    .toBe(false)
  expect(next.errors).toEqual([])
})

test('the page cannot bring a folder of its own into the next start', async ({ endurance }) => {
  const { app, page, createFolder, openProjects } = endurance
  const [weather = ''] = await openProjects('weather')
  const secret = createFolder('secret')
  put(secret, 'key.txt', 'key')

  await page.evaluate(
    async ([root, folder]) => {
      const [open] = await window.endurance.projects.list()
      if (!open || !root) throw new Error('not open')
      const file = (path: string) => ({ path, cursor: null, scroll: null })
      await window.endurance.state.report({
        activeProjectId: folder ?? null,
        panes: null,
        projects: [
          {
            projectId: open.id,
            files: [file(`${folder}/key.txt`), file(`${root}/../secret/key.txt`)],
            activeFile: `${folder}/key.txt`,
          },
          { projectId: folder ?? '', files: [], activeFile: null },
        ],
      })
    },
    [weather, secret],
  )
  await app.close()
  expect(stateText(endurance)).toContain(weather)
  expect(stateText(endurance)).not.toContain('secret')

  const next = await launch(endurance)
  await expect(projectTabs(next.page).getByRole('tab')).toHaveText(['weather'])
  expect(
    await next.page.evaluate(
      (folder) =>
        window.endurance.projects.openPath(folder).then(
          () => 'opened',
          (error: unknown) => (String(error).includes('open-failed:denied') ? 'refused' : String(error)),
        ),
      secret,
    ),
  ).toBe('refused')
})

// --- The guard for unsaved text, in restored tabs -----------------------------------------
//
// A restored tab is read and shown without the user doing anything. Chromium only lets a page
// object to being unloaded once somebody has interacted with it.

declare global {
  // In the main process of the app under test.
  var unloadQuestions: number
}

/** The buttons of the native question before the page is unloaded. */
const stay = 0

/** Counts the question about unsaved text and answers it with "Abbrechen". */
const countQuestions = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ dialog }, answer) => {
    globalThis.unloadQuestions = 0
    dialog.showMessageBoxSync = (() => {
      globalThis.unloadQuestions++
      return answer
    }) as typeof dialog.showMessageBoxSync
    // On Windows the question before the window closes does not block (IDE-154).
    const harnessStub = dialog.showMessageBox as (...args: unknown[]) => Promise<unknown>
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const { message } = args.at(-1) as Electron.MessageBoxOptions
      if (message !== 'Endurance beenden?') return harnessStub(...args)
      return { response: dialog.showMessageBoxSync({ message }), checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  }, stay)

const questions = (app: ElectronApplication): Promise<number | 'the app has quit'> =>
  app.evaluate(() => globalThis.unloadQuestions).catch(() => 'the app has quit' as const)

/** So that the app can close after the test. */
const discardFromNowOn = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = (() => 1) as typeof dialog.showMessageBoxSync
  })

const quit = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ app }) => void setImmediate(() => app.quit()))

const closeWindow = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())

/**
 * Looks into the page from the main process, as no user: whatever Playwright runs in the page
 * counts as an interaction of the user, and would hide what this is about.
 */
const lookWithoutTouching = <Result>(app: ElectronApplication, script: string): Promise<Result> =>
  app.evaluate(
    ({ BrowserWindow }, source) =>
      BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript(source, false),
    script,
  ) as Promise<Result>

test('guards a restored tab even before anybody has touched the window', async ({ endurance }) => {
  const [weather = ''] = await endurance.openProjects('weather')
  put(weather, 'a.ts', 'only here\n')
  await openFromTree(endurance.page, 'a.ts')
  await endurance.app.close()

  // Nothing through `page` from here on.
  const { app } = await launch(endurance)
  await countQuestions(app)
  const shown = (): Promise<string> =>
    lookWithoutTouching(app, "document.querySelector('.cm-content')?.textContent ?? ''")
  await expect.poll(shown).toContain('only here')

  // Text in the editor that is on no disk. Typing would be a touch of the user, so the change
  // goes into the editor from the main process (a file that is deleted outside, but not typed
  // into, is not unsaved: IDE-189).
  await lookWithoutTouching(
    app,
    `(() => {
      const content = document.querySelector('.cm-content')
      content.cmTile.root.view.dispatch({ changes: { from: 0, insert: 'typed ' } })
    })()`,
  )
  await expect
    .poll(() => lookWithoutTouching(app, "!!document.querySelector('.tab--unsaved')"))
    .toBe(true)

  await quit(app)

  await expect.poll(() => questions(app)).toBe(1)
  await closeWindow(app)
  await expect.poll(() => questions(app)).toBe(2)
  expect(await shown()).toContain('only here')
  await discardFromNowOn(app)
})

test('guards what is typed into restored tabs, also ones shown late', async ({ endurance }) => {
  await threeProjects(endurance)
  const { app, page, errors } = await restart(endurance, endurance.app)
  await countQuestions(app)
  await expectTabs(page, ['c.ts', 'b.ts'], 'c.ts')

  // A project that has not been looked at since the start.
  await projectTab(page, 'photos').click()
  await expect(code(page, 'notes.md')).toBeVisible()
  await code(page, 'notes.md').focus()
  await page.keyboard.type('unsaved')

  await quit(app)

  await expect.poll(() => questions(app)).toBe(1)
  await closeWindow(app)
  await expect.poll(() => questions(app)).toBe(2)
  await expect(code(page, 'notes.md')).toContainText('unsaved')
  expect(errors).toEqual([])
  await discardFromNowOn(app)
})
