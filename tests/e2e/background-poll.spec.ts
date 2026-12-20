// Recurring work in the background (IDE-181): a hidden window asks nothing, a project behind the
// front is not looked at, and both catch up at once. How the main process counts calls and how
// "hidden" is made: the test window is never shown (main/window/test-run.ts) and does not
// throttle, so it counts as visible. The test tells the page that it is hidden, the way
// Chromium does for a minimized window: `document.hidden` and a `visibilitychange` event.
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRepository, expect, openFolders, test, write } from './git-fixtures'
import type { Endurance } from './harness'

declare global {
  // In the main process of the app under test.
  var ipcCounts: Record<string, number>
}

/** Counts every call the page makes to the main process, by channel (invoke and send). */
async function countCalls(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const counts: Record<string, number> = {}
    globalThis.ipcCounts = counts
    const internals = ipcMain as unknown as {
      _invokeHandlers: Map<string, (...args: unknown[]) => unknown>
    }
    for (const [channel, handler] of [...internals._invokeHandlers]) {
      internals._invokeHandlers.set(channel, (...args: unknown[]) => {
        counts[channel] = (counts[channel] ?? 0) + 1
        return handler(...args)
      })
    }
    const emit = ipcMain.emit.bind(ipcMain)
    ipcMain.emit = ((channel: string, ...args: unknown[]) => {
      counts[channel] = (counts[channel] ?? 0) + 1
      return emit(channel, ...args)
    }) as typeof ipcMain.emit
  })
}

const takeCalls = (app: ElectronApplication): Promise<Record<string, number>> =>
  app.evaluate(() => {
    const taken = { ...globalThis.ipcCounts }
    // The same object stays in place: the wrappers count into it.
    for (const key of Object.keys(taken)) globalThis.ipcCounts[key] = 0
    return Object.fromEntries(Object.entries(taken).filter(([, count]) => count > 0))
  })

/** As if the window were minimized: the page is told, and the main process is not. */
const setHidden = (page: Page, hidden: boolean): Promise<void> =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  }, hidden)

interface Stores {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): { openFile(projectId: string, path: string): void }
}

/** The call that the file tree uses to open a file. */
const openFile = (page: Page, root: string, name: string): Promise<void> =>
  page.evaluate(
    ([projectRoot, path]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: Stores } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores.get('editor').openFile(project.id, path)
    },
    [root, join(root, name)] as const,
  )

const replaceOutside = (path: string, content: string): void => {
  writeFileSync(`${path}.tmp`, content)
  renameSync(`${path}.tmp`, path)
}

const shownLines = (page: Page, name: string) =>
  page.getByRole('textbox', { name, exact: true }).locator('.cm-line')

async function twoProjects(endurance: Endurance): Promise<[string, string]> {
  const one = createRepository(endurance, 'one', { 'a.ts': 'old\n', '.gitignore': 'build/\n' })
  const two = createRepository(endurance, 'two', { 'b.ts': 'b\n' })
  await openFolders(endurance, one, two)
  await endurance.page.getByRole('tab', { name: 'one', exact: true }).click()
  return [one, two]
}

test('a hidden window without sessions makes no call to the main process in 10 seconds', async ({
  endurance,
}) => {
  test.setTimeout(60_000)
  const { app, page } = endurance
  const [one] = await twoProjects(endurance)
  await openFile(page, one, 'a.ts')
  await expect(shownLines(page, 'a.ts').first()).toHaveText('old')
  // Everything that starts with a project has started.
  await page.waitForTimeout(3000)

  await setHidden(page, true)
  await page.waitForTimeout(1500)
  await countCalls(app)
  await page.waitForTimeout(10_000)
  const calls = await takeCalls(app)

  expect(calls, 'calls in 10 s while hidden').toEqual({})
})

test('a window that was hidden catches up at once with what changed meanwhile', async ({
  endurance,
}) => {
  const { page } = endurance
  const [one] = await twoProjects(endurance)
  await openFile(page, one, 'a.ts')
  await expect(shownLines(page, 'a.ts').first()).toHaveText('old')
  await page.waitForTimeout(1500)

  await setHidden(page, true)
  await page.waitForTimeout(500)
  replaceOutside(join(one, 'a.ts'), 'new\n')
  await page.waitForTimeout(2500)
  await expect(shownLines(page, 'a.ts').first(), 'not looked at while hidden').toHaveText('old')

  await setHidden(page, false)
  await expect(shownLines(page, 'a.ts').first()).toHaveText('new', { timeout: 2000 })
})

test('a project behind the front is looked at when it comes to the front', async ({
  endurance,
}) => {
  const { page } = endurance
  const [one] = await twoProjects(endurance)
  await openFile(page, one, 'a.ts')
  await expect(shownLines(page, 'a.ts').first()).toHaveText('old')
  await page.waitForTimeout(1500)

  await page.getByRole('tab', { name: 'two', exact: true }).click()
  await page.waitForTimeout(500)
  replaceOutside(join(one, 'a.ts'), 'new\n')
  await page.waitForTimeout(2000)
  await page.getByRole('tab', { name: 'one', exact: true }).click()

  await expect(shownLines(page, 'a.ts').first()).toHaveText('new', { timeout: 2000 })
})

test('a file in front is noticed quickly even where git ignores its folder', async ({
  endurance,
}) => {
  const { page } = endurance
  const [one] = await twoProjects(endurance)
  mkdirSync(join(one, 'build'))
  write(one, 'build/out.txt', 'built\n')
  await openFile(page, one, 'build/out.txt')
  await expect(shownLines(page, 'out.txt').first()).toHaveText('built')
  await page.waitForTimeout(1500)

  replaceOutside(join(one, 'build/out.txt'), 'rebuilt\n')
  await expect(shownLines(page, 'out.txt').first()).toHaveText('rebuilt', { timeout: 3000 })

  rmSync(join(one, 'build/out.txt'))
  await expect(page.getByTestId('disk-notice').filter({ visible: true })).toContainText(
    'gelöscht oder umbenannt',
    { timeout: 3000 },
  )
})
