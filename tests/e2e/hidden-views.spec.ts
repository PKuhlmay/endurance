// A project that is not in front is taken out of the layout (IDE-183), and what it holds must
// come back whole: scroll positions of the editor, the file tree and the terminal, and the size
// of the editor and the terminal after the window changed while the project was away.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'

interface Stores {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): { openFile(projectId: string, path: string): void }
}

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

/** The view of the project in front in one area: `files`, `editor`, `terminal` or `claude`. */
const front = (page: Page, area: string): Locator =>
  page.getByTestId(`area-${area}`).locator('.project-view:not(.project-view--hidden)')
const tab = (page: Page, name: string): Locator => page.getByRole('tab', { name, exact: true })
const scrollOf = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => element.scrollTop)

/** The width of the window's content, which the test changes while a project is away. */
const setWindowWidth = (app: ElectronApplication, width: number): Promise<void> =>
  app.evaluate(({ BrowserWindow }, value) => {
    const [window] = BrowserWindow.getAllWindows()
    const [, height = 800] = window?.getContentSize() ?? []
    window?.setContentSize(value, height)
  }, width)

/** The first line in view of the terminal in front; with `line`, scrolls there first. */
const terminalTop = (page: Page, line?: number): Promise<number> =>
  page.evaluate((scrollTo) => {
    interface Display {
      terminal: { scrollToLine(line: number): void; buffer: { active: { viewportY: number } } }
    }
    interface Stores {
      get(name: 'projects'): { activeId: string }
      get(name: 'terminal'): {
        stateOf(projectId: string): { activeId: string }
        displayOf(id: string): Display
      }
    }
    const root = document.querySelector('#app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Stores } } } }
    }
    const stores = root.__vue_app__.config.globalProperties.$pinia._s
    const store = stores.get('terminal')
    const { terminal } = store.displayOf(store.stateOf(stores.get('projects').activeId).activeId)
    if (scrollTo !== undefined) terminal.scrollToLine(scrollTo)
    return terminal.buffer.active.viewportY
  }, line)

/** What a command of the shell has written to a file, once it is there. */
async function written(path: string, expected: RegExp = /\n$/): Promise<string> {
  const read = (): string => (existsSync(path) ? readFileSync(path, 'utf8') : '')
  await expect.poll(read).toMatch(expected)
  return read()
}

/** The width of an element and of the box it lies in. */
const widthsOf = (locator: Locator): Promise<[number, number]> =>
  locator.evaluate((element) => [
    Math.round(element.getBoundingClientRect().width),
    Math.round(element.parentElement?.getBoundingClientRect().width ?? -1),
  ])

test('scroll positions, the editor and the terminal survive a project being away, also across a resize', async ({
  endurance,
}) => {
  test.setTimeout(90_000)
  const { app, page, errors } = endurance
  const [one = '', two = ''] = await endurance.openProjects('one', 'two')
  const lines = Array.from({ length: 1500 }, (_, i) => `export const value${i}: number = ${i}`)
  writeFileSync(join(one, 'long.ts'), `${lines.join('\n')}\n`)
  mkdirSync(join(one, 'many'))
  for (let i = 0; i < 150; i++) {
    writeFileSync(join(one, 'many', `f${String(i).padStart(3, '0')}.ts`), `${i}\n`)
  }
  writeFileSync(join(two, 'b.ts'), 'b\n')

  await tab(page, 'one').click()
  await openFile(page, one, 'long.ts')
  const editor = front(page, 'editor').locator('.cm-scroller').first()
  await expect(editor).toBeVisible()
  await editor.evaluate((element) => (element.scrollTop = 900))

  const files = front(page, 'files')
  await files.getByRole('treeitem', { name: 'many' }).click()
  await expect(files.getByRole('treeitem', { name: 'f000.ts' })).toBeVisible()
  const treeScroller = files.locator('[data-files-tree]').locator('xpath=..')
  await treeScroller.evaluate((element) => (element.scrollTop = 1200))

  const shell = front(page, 'terminal')
  await shell.getByRole('button', { name: 'Neues Terminal' }).click()
  const xterm = shell.locator('.xterm').filter({ visible: true })
  const screen = xterm.locator('.xterm-screen')
  await expect(screen).toBeVisible()
  await page.waitForTimeout(1200)
  await screen.click()
  await page.keyboard.type(`seq 1 300; stty size > first.txt; echo done > done.txt\n`)
  await written(join(one, 'done.txt'))
  const firstSize = await written(join(one, 'first.txt'), /\d+ \d+\n/)
  await terminalTop(page, 120)
  const before = {
    editor: await scrollOf(editor),
    tree: await scrollOf(treeScroller),
    terminal: await terminalTop(page),
  }
  expect(before.editor).toBeGreaterThan(800)
  expect(before.tree).toBeGreaterThan(1000)
  expect(before.terminal).toBeGreaterThan(0)

  // Away, and the window gets narrower and wider again while the project is out of sight.
  await tab(page, 'two').click()
  await page.waitForTimeout(300)
  await setWindowWidth(app, 1000)
  await page.waitForTimeout(400)
  await setWindowWidth(app, 1100)
  await page.waitForTimeout(400)
  await tab(page, 'one').click()
  await page.waitForTimeout(800)

  expect(await scrollOf(editor), 'the editor keeps its place').toBe(before.editor)
  expect(await scrollOf(treeScroller), 'the tree keeps its place').toBe(before.tree)
  expect(await terminalTop(page), 'the terminal keeps its place').toBe(before.terminal)

  // The editor and the terminal have the size of the box they are in now.
  const [editorWidth, editorBox] = await widthsOf(front(page, 'editor').locator('.cm-editor').first())
  expect(editorWidth).toBeGreaterThan(100)
  expect(editorWidth, 'the editor fills its box').toBeLessThanOrEqual(editorBox)
  const [terminalWidth, terminalBox] = await widthsOf(xterm)
  expect(terminalWidth).toBeGreaterThan(100)
  expect(Math.abs(terminalWidth - terminalBox), 'the terminal was fitted again').toBeLessThan(40)

  // Both still work: type into the editor, and the shell answers with the size it was given.
  await front(page, 'editor').getByRole('textbox', { name: 'long.ts', exact: true }).click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('// typed\n')
  await expect(front(page, 'editor').locator('.cm-line').first()).toHaveText('// typed')
  await screen.click()
  await page.keyboard.type('stty size > second.txt\n')
  const secondSize = await written(join(one, 'second.txt'), /\d+ \d+\n/)
  const [rows, columns] = secondSize.trim().split(' ').map(Number)
  expect(columns, 'the shell was told the new width while the project was away').not.toBe(
    Number(firstSize.trim().split(' ')[1]),
  )
  expect(columns, 'not squeezed to nothing').toBeGreaterThan(10)
  expect(rows).toBeGreaterThan(3)
  expect(errors).toEqual([])
})

/** Counts the calls of one invoke channel of the main process. */
async function countInvokes(app: ElectronApplication, channel: string): Promise<void> {
  await app.evaluate(({ ipcMain }, name) => {
    const internals = ipcMain as unknown as {
      _invokeHandlers: Map<string, (...args: unknown[]) => unknown>
    }
    const handler = internals._invokeHandlers.get(name)
    if (!handler) throw new Error(`No handler for ${name}`)
    const counter = { calls: 0 }
    ;(globalThis as unknown as { counted: Record<string, { calls: number }> }).counted ??= {}
    ;(globalThis as unknown as { counted: Record<string, { calls: number }> }).counted[name] =
      counter
    internals._invokeHandlers.set(name, (...args: unknown[]) => {
      counter.calls++
      return handler(...args)
    })
  }, channel)
}
const invokesOf = (app: ElectronApplication, channel: string): Promise<number> =>
  app.evaluate(
    (_electron, name) =>
      (globalThis as unknown as { counted: Record<string, { calls: number }> }).counted[name]
        ?.calls ?? -1,
    channel,
  )

test('sends few session reports while typing, and one when the window is hidden', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const [root = ''] = await endurance.openProjects('typing')
  writeFileSync(join(root, 'long.ts'), 'export const a = 1\n'.repeat(200))
  await openFile(page, root, 'long.ts')
  const content = page.locator('.project-view:not(.project-view--hidden) .cm-content').first()
  await expect(content).toBeVisible()
  await content.click()
  await page.waitForTimeout(800)
  await countInvokes(app, 'state:report')

  await page.keyboard.type('const typedHere = 12345 // and some more text here, ok then.', {
    delay: 20,
  })
  // 60 keys in 1.2 s: reports come at most every 250 ms, not with every key.
  const whileTyping = await invokesOf(app, 'state:report')
  expect(whileTyping).toBeGreaterThan(0)
  expect(whileTyping, 'session reports for 60 keys').toBeLessThanOrEqual(4)

  // Hiding the window sends what is waiting at once, without waiting for the next report.
  await page.keyboard.type('x')
  const before = await invokesOf(app, 'state:report')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })
  await expect.poll(() => invokesOf(app, 'state:report'), { timeout: 150 }).toBe(before + 1)
  expect(errors).toEqual([])
})
