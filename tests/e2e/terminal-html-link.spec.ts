import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fakeDoes } from './fake-claude'
import { expect, input, openSession, pane as claudePane, test } from './claude-fixtures'
import { clickMenu } from './harness'
import { openedUrls, stubOpenExternal } from './path-support'

/*
 * Paths to HTML files in the output of a terminal tab or a Claude session open in the browser on
 * a click (IDE-95). Real shells and the fake claude print the paths; the click is a real mouse
 * click on the cell where the path is drawn. Nothing opens in a real browser.
 */

declare global {
  // In the main process of the app under test.
  var pageQuestion: { answer: number; asked: Electron.MessageBoxOptions[] }
}

/**
 * The pages lie outside of the project, so each click asks first (IDE-139). The stand-in for the
 * native question records it and answers with button `answer` (1 opens, 0 cancels).
 */
test.beforeEach(async ({ claudes }) => {
  await stubOpenExternal(claudes.app)
  await claudes.app.evaluate(({ dialog }) => {
    globalThis.pageQuestion = { answer: 1, asked: [] }
    dialog.showMessageBox = (async (...args: unknown[]) => {
      // The question about trusting a folder (IDE-130) is not one about a page.
      const trust = globalThis.trustStub.answer(args.at(-1) as Electron.MessageBoxOptions)
      if (trust !== undefined) return { response: trust, checkboxChecked: false }
      globalThis.pageQuestion.asked.push(args.at(-1) as Electron.MessageBoxOptions)
      return { response: globalThis.pageQuestion.answer, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  })
})

const questionsAsked = (app: ElectronApplication): Promise<Electron.MessageBoxOptions[]> =>
  app.evaluate(() => globalThis.pageQuestion.asked)

const terminalPane = (page: Page): Locator =>
  page.getByTestId('terminal-pane').filter({ visible: true })
const shellTerminal = (page: Page): Locator =>
  terminalPane(page).locator('.xterm').filter({ visible: true })
const claudeTerminal = (page: Page): Locator =>
  claudePane(page).locator('.xterm').filter({ visible: true })

type Store = 'terminal' | 'claude'

/**
 * The screen position of a character of the last occurrence of `text` in the front terminal,
 * once it is there.
 */
async function pointAt(page: Page, store: Store, text: string, offset: number) {
  const find = () => look(page, store, text, offset)
  await expect.poll(async () => (await find()) !== null, { message: `"${text}" on screen` }).toBe(true)
  const point = await find()
  if (!point) throw new Error(`"${text}" is gone from the screen`)
  return point
}

function look(page: Page, store: Store, text: string, offset: number) {
  return page.evaluate(
    ({ name, needle, at }) => {
      interface Line {
        isWrapped: boolean
        translateToString(trim: boolean): string
      }
      interface Display {
        terminal: {
          cols: number
          rows: number
          element: HTMLElement
          buffer: { active: { length: number; viewportY: number; getLine(y: number): Line | undefined } }
        }
      }
      interface Stores {
        get(name: 'projects'): { activeId: string }
        get(name: 'terminal' | 'claude'): {
          stateOf(projectId: string): { activeId: string }
          displayOf(id: string): Display
        }
      }
      const root = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: Stores } } } }
      }
      const stores = root.__vue_app__.config.globalProperties.$pinia._s
      const owner = stores.get(name)
      const { terminal } = owner.displayOf(owner.stateOf(stores.get('projects').activeId).activeId)
      const { active } = terminal.buffer
      // The lines as the user reads them: wrapped rows put together at full width.
      let found: { first: number; index: number } | null = null
      for (let row = 0; row < active.length; row++) {
        if (active.getLine(row)?.isWrapped) continue
        let text = ''
        for (let next = row; next < active.length; next++) {
          const line = active.getLine(next)
          if (!line || (next > row && !line.isWrapped)) break
          text += line.translateToString(false)
        }
        const index = text.lastIndexOf(needle)
        if (index >= 0) found = { first: row, index }
      }
      if (!found) return null
      const place = found.index + at
      const row = found.first + Math.floor(place / terminal.cols) - active.viewportY
      const column = place % terminal.cols
      const screen = terminal.element.querySelector('.xterm-screen')?.getBoundingClientRect()
      if (!screen) throw new Error('no screen')
      return {
        x: screen.left + ((column + 0.5) * screen.width) / terminal.cols,
        y: screen.top + ((row + 0.5) * screen.height) / terminal.rows,
        rowHeight: screen.height / terminal.rows,
        cols: terminal.cols,
      }
    },
    { name: store, needle: text, at: offset },
  )
}

/** xterm.js puts the class `xterm-cursor-pointer` on this element while a link is hovered. */
const screenOf = (terminal: Locator): Locator => terminal.locator('.xterm-screen')

/**
 * Moves the mouse over a character of the path until the terminal shows the pointer. The shell
 * may still redraw its prompt after a resize, which moves the lines, so the position is taken
 * anew for every try.
 */
async function hover(page: Page, terminal: Locator, store: Store, path: string, offset = 3) {
  let point = await pointAt(page, store, path, offset)
  await expect
    .poll(
      async () => {
        point = await pointAt(page, store, path, offset)
        // From the row above: xterm.js asks for links once per row it enters. A try that came
        // before the path was drawn would otherwise stay without a link within the same row.
        await page.mouse.move(point.x, point.y - point.rowHeight)
        await page.mouse.move(point.x, point.y)
        return (await screenOf(terminal).getAttribute('class')) ?? ''
      },
      { message: `pointer over "${path}"` },
    )
    .toContain('xterm-cursor-pointer')
  return point
}

async function clickPath(page: Page, terminal: Locator, store: Store, path: string, offset = 3) {
  const { x, y } = await hover(page, terminal, store, path, offset)
  await page.mouse.click(x, y)
}

/** A page in a folder of its own, outside of the project. */
function makePage(folder: string, ...parts: string[]): string {
  const file = join(folder, ...parts)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '<!doctype html><title>made by claude</title>')
  return file
}

async function enter(page: Page, command: string): Promise<void> {
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

test('opens a path in the output of a terminal tab on a click', async ({ claudes }) => {
  const { app, page, errors, createFolder } = claudes
  await claudes.openProjects('weather')
  const terminal = shellTerminal(page)
  await expect(page.getByRole('tab', { name: 'zsh', exact: true })).toBeVisible()
  await terminal.click()
  const other = createFolder('re-local')

  // Another repository; umlauts, # and ? in the name; a full stop right behind the path.
  const odd = makePage(other, 'Ärger', 'a#1?.html')
  await enter(page, `print -r -- 'Seite: ${odd}.'`)
  await clickPath(page, terminal, 'terminal', odd)
  await expect.poll(() => openedUrls(app)).toEqual([`file://${other}/%C3%84rger/a%231%3F.html`])

  // Brackets, quotes and commas around the paths are not part of them.
  const plain = makePage(other, 'index.htm')
  await enter(page, `print -r -- '("${plain}", done)'`)
  await clickPath(page, terminal, 'terminal', plain)
  await expect.poll(() => openedUrls(app)).toHaveLength(2)
  expect((await openedUrls(app))[1]).toBe(`file://${other}/index.htm`)

  // A path that the terminal wraps at the end of the line is one path. Click in its last row.
  const { cols } = await pointAt(page, 'terminal', 'Seite: ', 0)
  const deep: string[] = []
  while (deep.join('/').length < cols * 2 + 20) deep.push('folder-with-a-long-name-'.repeat(3))
  const wrapped = makePage(other, ...deep, 'wrapped.html')
  await enter(page, `print -r -- "Lang: ${wrapped}"`)
  await clickPath(page, terminal, 'terminal', wrapped, wrapped.length - 4)
  await expect.poll(() => openedUrls(app)).toHaveLength(3)
  expect((await openedUrls(app))[2]).toBe(`file://${wrapped}`)
  // Each of the three pages lies outside of every project: each was asked about, by its path.
  const asked = await questionsAsked(app)
  expect(asked.map((question) => question.message)).toEqual(Array(3).fill('Seite außerhalb der Projekte öffnen?'))
  expect(asked[0]?.detail).toContain(odd)

  expect(errors).toEqual([])
})

test('opens nothing if the question about a page outside of the projects is answered with no', async ({
  claudes,
}) => {
  const { app, page, errors, createFolder } = claudes
  await claudes.openProjects('weather')
  const terminal = shellTerminal(page)
  await expect(page.getByRole('tab', { name: 'zsh', exact: true })).toBeVisible()
  await terminal.click()
  await app.evaluate(() => {
    globalThis.pageQuestion.answer = 0
  })
  const report = makePage(createFolder('re-local'), 'no.html')

  await enter(page, `print -r -- 'Nein: ${report}'`)
  await clickPath(page, terminal, 'terminal', report)

  await expect.poll(async () => (await questionsAsked(app)).length).toBe(1)
  expect(await openedUrls(app)).toEqual([])
  // No notice either: the user said no, nothing went wrong.
  await expect(page.getByTestId('link-notice')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('opens nothing for other files, a drag over the path, or a page that is gone', async ({
  claudes,
}) => {
  const { app, page, errors, createFolder } = claudes
  await claudes.openProjects('weather')
  const terminal = shellTerminal(page)
  await expect(page.getByRole('tab', { name: 'zsh', exact: true })).toBeVisible()
  await terminal.click()
  const other = createFolder('re-local')

  // Not a page: no link at all, so no pointer.
  const notes = makePage(other, 'notes.txt')
  await enter(page, `print -r -- 'Notizen: ${notes}'`)
  const at = await pointAt(page, 'terminal', notes, 3)
  await page.mouse.move(at.x - 5, at.y)
  await page.mouse.move(at.x, at.y)
  await expect(screenOf(terminal)).not.toHaveClass(/xterm-cursor-pointer/)
  await page.mouse.click(at.x, at.y)

  // A drag over a path selects text; it is no click.
  const page1 = makePage(other, 'drag.html')
  await enter(page, `print -r -- 'Ziehen: ${page1}'`)
  const from = await hover(page, terminal, 'terminal', page1, 3)
  const to = await pointAt(page, 'terminal', page1, 12)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, from.y)
  await page.mouse.move(to.x, to.y)
  await page.mouse.up()

  // A page that is gone: the click says so, and the message can be closed.
  const gone = join(other, 'gone.html')
  await enter(page, `print -r -- 'Weg: ${gone}'`)
  await clickPath(page, terminal, 'terminal', gone)
  const linkNotice = page.getByTestId('link-notice')
  await expect(linkNotice).toContainText(/„gone\.html“ ist nicht mehr da\./)
  await linkNotice.getByRole('button', { name: 'Hinweis ausblenden' }).focus()
  await linkNotice.getByRole('button', { name: 'Hinweis ausblenden' }).press('Enter')
  await expect(linkNotice).toHaveCount(0)
  // The × had the focus; it must not fall to the page (IDE-171).
  await expect
    .poll(() => page.evaluate(() => document.activeElement === document.body))
    .toBe(false)

  expect(await openedUrls(app)).toEqual([])
  expect(errors).toEqual([])
})

test('opens a path in the output of a Claude session on a click', async ({ claudes }) => {
  const { app, page, errors, tempDir, createFolder } = claudes
  const [, start] = await openSession(claudes)
  const other = createFolder('re-local')
  const report = makePage(other, 'Übersicht', 'index.html')

  await fakeDoes(tempDir, start.pid, { print: `\r\nFertig: ${report}.\r\n> ` })
  await expect(input(page)).toBeFocused()
  await clickPath(page, claudeTerminal(page), 'claude', report)

  await expect.poll(() => openedUrls(app)).toEqual([`file://${other}/%C3%9Cbersicht/index.html`])
  expect(errors).toEqual([])
})

// IDE-170
test('opens the last path of a terminal with F9 and from the menu, and says when there is none', async ({
  claudes,
}) => {
  const { app, page, errors, createFolder } = claudes
  await claudes.openProjects('weather')
  const terminal = shellTerminal(page)
  await expect(page.getByRole('tab', { name: 'zsh', exact: true })).toBeVisible()
  await terminal.click()
  const other = createFolder('re-local')

  await page.keyboard.press('F9')
  await expect(page.getByTestId('live-polite')).toHaveText('Im Terminal steht kein Pfad zu einer HTML-Datei.')
  expect(await openedUrls(app)).toEqual([])

  const first = makePage(other, 'one.html')
  const last = makePage(other, 'two.html')
  // The word is split in the command, so only the output has it whole: the shell shows what is typed
  // before it prints, and wraps it in a way that may leave no path to find yet.
  await enter(page, `print -r -- '${first}'; print -r -- 'Fer''tig: ${last}.'`)
  await pointAt(page, 'terminal', `Fertig: ${last}.`, 0)
  await page.keyboard.press('F9')
  await expect.poll(() => openedUrls(app)).toEqual([`file://${other}/two.html`])

  await clickMenu(app, 'shortcut-openHtmlPath')
  await expect.poll(() => openedUrls(app)).toHaveLength(2)
  expect(errors).toEqual([])
})
