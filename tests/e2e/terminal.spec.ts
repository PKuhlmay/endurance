import type { Locator, Page } from '@playwright/test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  answerQuestions,
  clickMenu,
  expect,
  keep,
  proceed,
  questions,
  test as base,
  type Endurance,
} from './harness'
import { onMac, wordLeft, wordRight } from './platform'

/*
 * Commands are typed into real shells. Those have the harness's own ZDOTDIR; its .zshrc turns
 * the history off and leaves a file behind for each shell on a terminal. Nothing is typed
 * before that file is there, so a shell with the user's profile would never get a command.
 */
const zshrc = [
  'unset HISTFILE',
  'bindkey -e',
  "PS1='%% '",
  '[[ -t 0 ]] && : > "$ZDOTDIR/shell-$$"',
  '',
].join('\n')

interface Terminals extends Endurance {
  zdotdir: string
  /** The process ids of all shells that have started on a terminal. */
  shells(): number[]
}

/** Every process that a test has seen. None may be left when it ends. */
const seen = new Set<number>()

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const test = base.extend<{ terminals: Terminals }>({
  terminals: async ({ endurance }, use) => {
    const zdotdir = join(endurance.tempDir, 'zsh')
    writeFileSync(join(zdotdir, '.zshenv'), 'skip_global_compinit=1\n')
    writeFileSync(join(zdotdir, '.zshrc'), zshrc)
    const shells = (): number[] =>
      readdirSync(zdotdir).flatMap((name) => {
        const pid = Number(/^shell-(\d+)$/.exec(name)?.[1] ?? 0)
        if (pid > 0) seen.add(pid)
        return pid > 0 ? [pid] : []
      })

    await use({ ...endurance, zdotdir, shells })

    shells()
    // Quitting the app ends them. This waits for it, and fails the test if one stays.
    await endurance.app.close().catch(() => {})
    const left = (): number[] => [...seen].filter(isAlive)
    try {
      await expect.poll(left, { message: 'processes left behind' }).toEqual([])
    } finally {
      for (const pid of left()) process.kill(pid, 'SIGKILL')
      seen.clear()
    }
  },
})

const pane = (page: Page): Locator => page.getByTestId('terminal-pane').filter({ visible: true })
const tabs = (page: Page): Locator =>
  pane(page).getByRole('tablist', { name: 'Offene Terminals' }).getByRole('tab')
const tab = (page: Page, name: string): Locator =>
  pane(page).getByRole('tab', { name, exact: true })
const shownTerminal = (page: Page): Locator => pane(page).locator('.xterm').filter({ visible: true })
const input = (page: Page): Locator => shownTerminal(page).locator('textarea')
const addTerminal = (page: Page): Locator =>
  pane(page).getByRole('button', { name: 'Neues Terminal' })
const projectTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })

/** Opens projects and waits until the shell of the one in front runs. */
async function openWithShell(terminals: Terminals, ...names: string[]): Promise<string[]> {
  const folders = await terminals.openProjects(...names)
  await expect.poll(() => terminals.shells().length).toBeGreaterThan(0)
  await expect(tab(terminals.page, 'zsh')).toBeVisible()
  return folders
}

/** Puts the cursor into the shown terminal. */
async function focusTerminal(page: Page): Promise<void> {
  await shownTerminal(page).click()
  await expect(input(page)).toBeFocused()
}

async function enter(page: Page, command: string): Promise<void> {
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

/** Waits for a file that a command writes, and returns what is in it. */
async function written(path: string, expected: string | RegExp = /\n$/): Promise<string> {
  const read = (): string => (existsSync(path) ? readFileSync(path, 'utf8') : '')
  if (typeof expected === 'string') await expect.poll(read).toBe(expected)
  else await expect.poll(read).toMatch(expected)
  return read()
}

/** A process id that a command has written to a file. */
async function pidIn(path: string): Promise<number> {
  const pid = Number((await written(path, /^\d+\n$/)).trim())
  seen.add(pid)
  return pid
}

const gone = async (...pids: number[]): Promise<void> => {
  await expect.poll(() => pids.filter(isAlive), { message: 'processes still running' }).toEqual([])
}

interface TerminalState {
  /** With lines that the terminal had to wrap put together again. */
  text: string
  /** Line by line as drawn. */
  drawn: string[]
  cols: number
  rows: number
  renderer: string
}

/** The text and size of the terminal in front, read from the store of the running app. */
function terminalState(page: Page): Promise<TerminalState> {
  return page.evaluate(() => {
    interface Display {
      terminal: {
        cols: number
        rows: number
        element?: HTMLElement
        buffer: {
          active: {
            length: number
            getLine(
              index: number,
            ): { isWrapped: boolean; translateToString(trim: boolean): string } | undefined
          }
        }
      }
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
    const { active } = terminal.buffer
    const drawn: string[] = []
    let text = ''
    for (let index = 0; index < active.length; index++) {
      const line = active.getLine(index)
      const wraps = active.getLine(index + 1)?.isWrapped === true
      drawn.push(line?.translateToString(true) ?? '')
      text += (line?.translateToString(!wraps) ?? '') + (wraps ? '' : '\n')
    }
    return {
      text,
      drawn,
      cols: terminal.cols,
      rows: terminal.rows,
      renderer: terminal.element?.dataset.renderer ?? '',
    }
  })
}

const screenText = async (page: Page): Promise<string> => (await terminalState(page)).text

/** Starts a job in the background and one in the foreground, which stays there. */
async function startJobs(
  page: Page,
  folder: string,
  front = "sh -c 'echo $$ > front.pid; exec sleep 312'",
): Promise<number[]> {
  await focusTerminal(page)
  await enter(page, "sh -c 'echo $$ > back.pid; exec sleep 311' &")
  const background = await pidIn(join(folder, 'back.pid'))
  await enter(page, front)
  return [background, await pidIn(join(folder, 'front.pid'))]
}

test('opens zsh in the project folder, as a login and interactive shell', async ({ terminals }) => {
  const { page, errors, zdotdir, shells } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  await expect(tabs(page)).toHaveText(['zsh'])
  // A shell that opens by itself does not take the cursor.
  await expect(input(page)).not.toBeFocused()
  await focusTerminal(page)

  await enter(
    page,
    'print -r -- "$$|$PWD|$TERM|$COLORTERM|$TERM_PROGRAM|${options[login]}|' +
      '${options[interactive]}|$ZDOTDIR|${HISTFILE:-none}|$(locale charmap)" > env.txt',
  )

  const [pid, ...rest] = (await written(join(weather, 'env.txt'))).trim().split('|')
  expect(shells()).toContain(Number(pid))
  expect(rest).toEqual([
    weather,
    'xterm-256color',
    'truecolor',
    'Endurance',
    'on',
    'on',
    zdotdir,
    'none',
    'UTF-8',
  ])
  await enter(page, "print -r -- 'Grüße ─ ✓'")
  await expect.poll(() => screenText(page)).toContain('\nGrüße ─ ✓\n')
  // The shell has the size that the terminal shows, which fills the pane.
  await enter(page, 'stty size > size.txt')
  const { rows, cols, renderer } = await terminalState(page)
  await written(join(weather, 'size.txt'), `${rows} ${cols}\n`)
  expect(cols).not.toBe(80)
  expect(['webgl', 'dom']).toContain(renderer)
  expect(errors).toEqual([])
})

test('keeps the terminals of a project running while another is in front', async ({
  terminals,
}) => {
  const { app, page, errors, shells } = terminals
  // The first one comes to the front.
  const [cash = '', weather = ''] = await terminals.openProjects('cash', 'weather')
  // Only the project in front gets its shell yet.
  await expect.poll(() => shells().length).toBe(1)
  await expect(tab(page, 'zsh')).toBeVisible()
  await focusTerminal(page)
  await enter(page, 'sleep 2; print -r -- "late from $PWD" | tee late.txt')
  await expect.poll(() => screenText(page)).toContain('tee late.txt')
  await expect.poll(async () => (await terminalState(page)).renderer).toMatch(/webgl|dom/)
  const hidden = page.locator('.xterm').first()
  const visibleRenderer = await hidden.getAttribute('data-renderer')

  await projectTab(page, 'weather').click()
  await expect.poll(() => shells().length).toBe(2)
  await expect(tabs(page)).toHaveText(['zsh'])
  await focusTerminal(page)
  await enter(page, 'pwd > here.txt')
  await written(join(weather, 'here.txt'), `${weather}\n`)
  // The terminal that is not shown gives its WebGL context back, and goes on running.
  expect(await hidden.getAttribute('data-renderer')).toBe('dom')
  await written(join(cash, 'late.txt'), `late from ${cash}\n`)

  // The window changes while that terminal is hidden; it is fitted when it comes back.
  const size = async (): Promise<string> => {
    const { rows, cols } = await terminalState(page)
    return `${rows} ${cols}`
  }
  const before = await terminalState(page)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 850))
  await page.getByRole('separator', { name: 'Höhe der unteren Fläche' }).press('Shift+ArrowUp')
  // The terminal in front is fitted a moment later.
  await expect
    .poll(async () => {
      const now = await terminalState(page)
      return now.rows > before.rows && now.cols > before.cols
    })
    .toBe(true)
  const resized = await size()
  await projectTab(page, 'cash').click()

  await expect.poll(() => screenText(page)).toContain(`late from ${cash}`)
  expect(await hidden.getAttribute('data-renderer')).toBe(visibleRenderer)
  await expect.poll(size).toBe(resized)
  await focusTerminal(page)
  await enter(page, 'stty size > size.txt')
  await written(join(cash, 'size.txt'), `${resized}\n`)
  expect(errors).toEqual([])
})

test('takes a new font size from the menu, fits its columns again and tells the shell (IDE-175)', async ({
  terminals,
}) => {
  const { page, app, errors } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  await focusTerminal(page)
  const before = await terminalState(page)

  await clickMenu(app, 'shortcut-fontLarger')
  await clickMenu(app, 'shortcut-fontLarger')

  // Wider cells, so fewer columns in the same pane; the shell is told the same number.
  await expect.poll(async () => (await terminalState(page)).cols).toBeLessThan(before.cols)
  const larger = await terminalState(page)
  // The pty hears of a size at most every 100 ms (IDE-183): the shell may learn the second step a
  // moment after the cells change, so it is asked until it answers with the new size.
  const sizeFile = join(weather, 'size.txt')
  await expect
    .poll(async () => {
      await enter(page, 'stty size > size.txt')
      await page.waitForTimeout(200)
      return existsSync(sizeFile) ? readFileSync(sizeFile, 'utf8') : ''
    })
    .toBe(`${larger.rows} ${larger.cols}\n`)
  // The terminal font is the one that changed here, and the focus is still in the terminal.
  const editorSize = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue('--font-size-editor'),
  )
  expect(editorSize).toBe('13px')
  await expect(input(page)).toBeFocused()

  await clickMenu(app, 'shortcut-fontReset')
  await expect.poll(async () => (await terminalState(page)).cols).toBe(before.cols)
  expect(errors).toEqual([])
})

test('has several tabs per project, chosen by mouse and keyboard', async ({ terminals }) => {
  const { page, errors, shells } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  await focusTerminal(page)
  await enter(page, 'export MARK=first')

  await addTerminal(page).click()

  await expect(tabs(page)).toHaveText(['zsh', 'zsh 2'])
  await expect(tab(page, 'zsh 2')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => shells().length).toBe(2)
  await expect(input(page)).toBeFocused()
  await enter(page, 'print -r -- ${MARK:-second} > two.txt')
  await written(join(weather, 'two.txt'), 'second\n')

  await tab(page, 'zsh').click()
  await expect(input(page)).toBeFocused()
  await enter(page, 'print -r -- $MARK > one.txt')
  await written(join(weather, 'one.txt'), 'first\n')

  // On the tabs, the arrow keys choose and Delete closes.
  await tab(page, 'zsh').focus()
  await page.keyboard.press('ArrowRight')
  await expect(tab(page, 'zsh 2')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'zsh 2')).toBeFocused()
  const [first, second] = shells()
  await page.keyboard.press('Delete')
  await expect(tabs(page)).toHaveText(['zsh'])
  await expect(input(page)).toBeFocused()
  await expect.poll(() => [first, second].filter((pid) => isAlive(pid ?? 0)).length).toBe(1)
  expect(errors).toEqual([])
})

test('renames a terminal tab by double click, F2 and the context menu', async ({ terminals }) => {
  const { page, errors } = terminals
  await openWithShell(terminals, 'weather')
  const field = pane(page).getByRole('textbox', { name: 'Name des Terminals' })
  await addTerminal(page).click()
  await expect(tabs(page)).toHaveText(['zsh', 'zsh 2'])
  await expect(tab(page, 'zsh 2')).toHaveAttribute('title', 'Umbenennen mit Doppelklick oder F2')

  // Double click: Enter keeps the name, and the cursor is back on the tab.
  await tab(page, 'zsh 2').dblclick()
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('zsh 2')
  await field.fill('Dev-Server')
  await field.press('Enter')
  await expect(tabs(page)).toHaveText(['zsh', 'Dev-Server'])
  await expect(tab(page, 'Dev-Server')).toBeFocused()
  await expect(pane(page).getByTitle('Dev-Server schließen')).toHaveCount(1)

  // Escape drops what was typed.
  await tab(page, 'Dev-Server').press('F2')
  await field.fill('Verworfen')
  await field.press('Escape')
  await expect(tabs(page)).toHaveText(['zsh', 'Dev-Server'])
  await expect(field).toHaveCount(0)

  // F2 on a tab that is not in front; losing the focus keeps the name.
  await tab(page, 'zsh').click()
  await tab(page, 'zsh').press('F2')
  await field.fill('Tests')
  await page.getByRole('button', { name: 'Neues Terminal' }).focus()
  await expect(tabs(page)).toHaveText(['Tests', 'Dev-Server'])

  // An empty name goes back to the automatic title.
  await tab(page, 'Tests').dblclick()
  await field.fill('  ')
  await field.press('Enter')
  await expect(tabs(page)).toHaveText(['zsh', 'Dev-Server'])

  // The tabs are tied to the panel of the terminals, which the tab in front names (IDE-176);
  // the bare Backspace closes nothing, Delete does.
  const panel = pane(page).getByRole('tabpanel')
  await expect(panel).toHaveAccessibleName('zsh')
  await expect(tab(page, 'Dev-Server')).toHaveAttribute('aria-controls', (await panel.getAttribute('id')) ?? 'no id')
  await tab(page, 'Dev-Server').press('Backspace')
  await expect(tabs(page)).toHaveCount(2)

  // The context menu has "Umbenennen" and "Schließen".
  await tab(page, 'Dev-Server').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Aktionen für Dev-Server' })
  await expect(menu.getByRole('menuitem')).toHaveText(['UmbenennenF2', 'Schließen'])
  await menu.getByRole('menuitem', { name: 'Umbenennen' }).click()
  await expect(field).toBeFocused()
  await field.fill('Datenbank')
  await field.press('Enter')
  await expect(tabs(page)).toHaveText(['zsh', 'Datenbank'])

  await tab(page, 'Datenbank').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Schließen' }).click()
  await expect(tabs(page)).toHaveText(['zsh'])
  expect(errors).toEqual([])
})

test('keeps a chosen name while the number of the other tabs follows the free ones', async ({
  terminals,
}) => {
  const { page, errors } = terminals
  await openWithShell(terminals, 'weather')
  await tab(page, 'zsh').dblclick()
  await pane(page).getByRole('textbox', { name: 'Name des Terminals' }).fill('x'.repeat(100))
  await page.keyboard.press('Enter')
  // Long names are cut to the limit, and the tab shows them with an ellipsis.
  const name = 'x'.repeat(60)
  await expect(tabs(page)).toHaveText([name])
  const shown = tab(page, name).locator('.name')
  expect(await shown.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)

  await addTerminal(page).click()
  await expect(tabs(page)).toHaveText([name, 'zsh 2'])
  expect(errors).toEqual([])
})

test('hiding the terminal with its icon does not end the shell', async ({ terminals }) => {
  const { page, errors } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  await focusTerminal(page)
  await enter(page, 'print -r -- $$ > pid.txt')
  const pid = await pidIn(join(weather, 'pid.txt'))
  const icon = page
    .getByTestId('area-tool-rail')
    .getByRole('button', { name: 'Terminal', exact: true })

  await icon.click()
  await expect(page.getByTestId('area-terminal')).toBeHidden()
  await page.waitForTimeout(300)
  expect(isAlive(pid)).toBe(true)

  await icon.click()
  await expect(page.getByTestId('area-terminal')).toBeVisible()
  await focusTerminal(page)
  await enter(page, 'print -r -- $$ > again.txt')
  expect(await pidIn(join(weather, 'again.txt'))).toBe(pid)
  expect(errors).toEqual([])
})

test('jumps a word with ⌥← and ⌥→', async ({ terminals }) => {
  const { page } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  await focusTerminal(page)
  await page.keyboard.type('print -r -- one two three')

  await page.keyboard.press(wordLeft)
  await page.keyboard.press(wordLeft)
  await page.keyboard.type('X')
  await page.keyboard.press(wordRight)
  await page.keyboard.type('Y')
  await page.keyboard.press('Control+e')
  await enter(page, ' > words.txt')

  await written(join(weather, 'words.txt'), /^one Xtwo( Y|Y )three\n$/)
})

test('passes Ctrl keys to the shell and keeps the shortcuts of the app', async ({ terminals }) => {
  const { page, errors } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  writeFileSync(join(weather, 'notes.txt'), 'old\n')
  await focusTerminal(page)

  await enter(page, 'sleep 30')
  await expect.poll(() => screenText(page)).toContain('sleep 30')
  await page.keyboard.press('Control+c')
  await enter(page, 'print -r -- $? > status.txt')
  await written(join(weather, 'status.txt'), '130\n')

  await page.keyboard.type('print -r -- keep drop')
  await page.keyboard.press('Control+w')
  await enter(page, '> word.txt')
  await written(join(weather, 'word.txt'), 'keep\n')
  // Ctrl+P is the shell's history, not quick open.
  await page.keyboard.press('Control+p')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Control+c')

  // Outside of a Mac the main key is Strg, which the shell keeps while it has the focus
  // (docs/architecture.md, "Platform"), so the shortcuts of the app below are a Mac's.
  if (!onMac) {
    expect(errors).toEqual([])
    return
  }

  // ⌘P opens quick open, and the cursor comes back to the terminal.
  await page.keyboard.press('ControlOrMeta+p')
  const quickOpen = page.getByRole('combobox', { name: 'Dateiname' })
  await expect(quickOpen).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(input(page)).toBeFocused()

  // ⌘S saves the file in front, also from the terminal.
  await page.keyboard.press('ControlOrMeta+p')
  await quickOpen.fill('notes')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  const editor = page.getByTestId('area-editor').locator('.cm-content').filter({ visible: true })
  await expect(editor).toBeFocused()
  await page.keyboard.type('new ')
  await focusTerminal(page)
  await page.keyboard.press('ControlOrMeta+s')
  await written(join(weather, 'notes.txt'), 'new old\n')

  await page.keyboard.press('Shift+ControlOrMeta+f')
  await expect(page.getByRole('searchbox', { name: 'Im Projekt suchen' })).toBeFocused()
  expect(errors).toEqual([])
})

test('pastes into the terminal and copies its selection', async ({ terminals }) => {
  const { page } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  await focusTerminal(page)

  // The events that "Einfügen" and "Kopieren" of the Edit menu cause, with data of their own:
  // the clipboard of the user stays as it is.
  await input(page).evaluate((textarea) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'print -r -- pasted > paste.txt')
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }))
  })
  await page.keyboard.press('Enter')
  await written(join(weather, 'paste.txt'), 'pasted\n')

  await enter(page, 'print -r -- copy-$((6*7))')
  await expect.poll(() => screenText(page)).toContain('\ncopy-42\n')
  const line = await shownTerminal(page).evaluate((element) => {
    const rows = element.querySelector('.xterm-screen')
    if (!rows) return null
    const { x, y, width, height } = rows.getBoundingClientRect()
    return { x, y, width, height }
  })
  const { drawn, rows } = await terminalState(page)
  const index = drawn.indexOf('copy-42')
  // A triple click selects the line, as with the mouse of the user.
  const y = (line?.y ?? 0) + ((line?.height ?? 0) / rows) * (index + 0.5)
  await page.mouse.click((line?.x ?? 0) + 20, y, { clickCount: 3 })
  const copied = await shownTerminal(page).evaluate((element) => {
    const clipboardData = new DataTransfer()
    element.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true }))
    return clipboardData.getData('text/plain')
  })
  expect(copied.trim()).toBe('copy-42')
})

test('closes the focused terminal tab with ⌘W, and a file tab only elsewhere', async ({
  terminals,
}) => {
  const { app, page, errors } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  writeFileSync(join(weather, 'a.txt'), 'a\n')
  const fileTabs = page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab')
  await page.getByRole('treeitem', { name: 'a.txt' }).click()
  await expect(fileTabs).toHaveText(['a.txt'])
  await addTerminal(page).click()
  await expect(tabs(page)).toHaveCount(2)
  await expect(input(page)).toBeFocused()

  await clickMenu(app, 'close-file-tab')
  await expect(tabs(page)).toHaveText(['zsh'])
  await expect(input(page)).toBeFocused()
  await clickMenu(app, 'close-file-tab')
  await expect(tabs(page)).toHaveCount(0)
  await expect(pane(page)).toContainText('Noch kein Terminal.')
  await expect(addTerminal(page)).toBeFocused()
  // The cursor is still in the terminals: the file stays.
  await clickMenu(app, 'close-file-tab')
  await expect(fileTabs).toHaveText(['a.txt'])

  await page.getByTestId('area-editor').locator('.cm-content').click()
  await clickMenu(app, 'close-file-tab')
  await expect(fileTabs).toHaveCount(0)
  expect(errors).toEqual([])
})

test('asks before closing a terminal with a running job, and ends its processes', async ({
  terminals,
}) => {
  const { app, page, errors, shells } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  const jobs = await startJobs(page, weather)
  const processes = [...shells(), ...jobs]
  const close = pane(page).getByTitle('zsh schließen')
  await answerQuestions(app, keep)

  await close.click()

  await expect.poll(() => questions(app)).toEqual([
    ['Terminal schließen?', 'Im Terminal läuft noch „sleep“. Der Prozess wird dabei beendet.'],
  ])
  await expect(tabs(page)).toHaveText(['zsh'])
  expect(processes.map(isAlive)).toEqual([true, true, true])

  await answerQuestions(app, proceed)
  await close.click()

  await expect(tabs(page)).toHaveCount(0)
  await gone(...processes)

  // A terminal without a job closes without a question.
  await addTerminal(page).click()
  await expect.poll(() => shells().length).toBe(2)
  await expect(tab(page, 'zsh')).toBeVisible()
  await focusTerminal(page)
  await enter(page, ': > ready.txt')
  await expect.poll(() => existsSync(join(weather, 'ready.txt'))).toBe(true)
  await pane(page).getByTitle('zsh schließen').click()
  await expect(tabs(page)).toHaveCount(0)
  await gone(...shells())
  expect(await questions(app)).toHaveLength(2)
  expect(errors).toEqual([])
})

test('asks before closing a project with running jobs, and ends them with it', async ({
  terminals,
}) => {
  const { app, page, errors, shells } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  const jobs = await startJobs(page, weather)
  const processes = [...shells(), ...jobs]
  const close = page.getByTitle('weather schließen')
  await answerQuestions(app, keep)

  await close.click()

  await expect.poll(() => questions(app)).toEqual([
    ['„weather“ schließen?', 'Im Terminal läuft noch „sleep“. Der Prozess wird dabei beendet.'],
  ])
  await expect(projectTab(page, 'weather')).toBeVisible()
  expect(processes.map(isAlive)).toEqual([true, true, true])

  await answerQuestions(app, proceed)
  await close.click()

  await expect(page.getByTestId('start-screen')).toBeVisible()
  await gone(...processes)
  expect(errors).toEqual([])
})

test('asks before a reload that would end a job, and ends the terminals with it', async ({
  terminals,
}) => {
  const { app, page, shells } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  const jobs = await startJobs(page, weather)
  const processes = [...shells(), ...jobs]
  await answerQuestions(app, keep)

  await clickMenu(app, 'reload')

  await expect.poll(async () => (await questions(app)).map(([message]) => message)).toEqual([
    'Fenster neu laden?',
  ])
  await expect(tabs(page)).toHaveText(['zsh'])
  expect(processes.map(isAlive)).toEqual([true, true, true])

  await answerQuestions(app, proceed)
  const loaded = page.waitForEvent('load')
  await clickMenu(app, 'reload')
  await loaded

  await gone(...processes)
  // The new page starts a new shell.
  await expect.poll(() => shells().length).toBe(2)
  await expect(tabs(page)).toHaveText(['zsh'])
})

test('asks before quitting, and leaves no process behind', async ({ terminals }) => {
  const { app, page, shells } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  // A job that ignores the hangup would outlive an app that only lets the terminal go.
  const jobs = await startJobs(
    page,
    weather,
    `sh -c 'trap "" HUP TERM; echo $$ > front.pid; exec sleep 313'`,
  )
  const processes = [...shells(), ...jobs]
  await answerQuestions(app, keep)

  await app.evaluate(({ app: electronApp }) => {
    setTimeout(() => electronApp.quit(), 0)
  })

  await expect.poll(async () => (await questions(app)).map(([message]) => message)).toEqual([
    'Endurance beenden?',
  ])
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  expect(processes.map(isAlive)).toEqual([true, true, true])

  await answerQuestions(app, proceed)
  await app.close()

  await gone(...processes)
})

test('shows that a shell has ended, and lets its tab be closed', async ({ terminals }) => {
  const { app, page, errors, shells } = terminals
  await openWithShell(terminals, 'weather')
  await focusTerminal(page)
  await answerQuestions(app, keep)

  await enter(page, 'exit 3')

  await expect(tabs(page)).toHaveText(['zsh · beendet'])
  await expect.poll(() => screenText(page)).toContain('[Prozess beendet (Code 3)]')
  await gone(...shells())
  await pane(page).getByTitle('zsh schließen').click()
  await expect(tabs(page)).toHaveCount(0)
  await addTerminal(page).click()
  await expect(tabs(page)).toHaveText(['zsh'])
  await expect.poll(() => shells().length).toBe(2)
  expect(await questions(app)).toEqual([])
  expect(errors).toEqual([])
})

test('starts a shell that has ended again, from the tab, by button or by keyboard (IDE-194)', async ({
  terminals,
}) => {
  const { app, page, errors, shells } = terminals
  const [folder = ''] = await openWithShell(terminals, 'weather')
  const ended = pane(page).getByTestId('terminal-ended')
  await focusTerminal(page)
  await answerQuestions(app, keep)
  await expect(ended).toHaveCount(0)

  await enter(page, 'exit 3')

  await expect(tabs(page)).toHaveText(['zsh · beendet'])
  await expect(ended).toContainText('„zsh“ ist beendet.')
  // Nothing starts by itself.
  await gone(...shells())
  expect(shells()).toHaveLength(1)

  // With the button: the same tab, a new shell, and the cursor in it.
  await ended.getByRole('button', { name: 'Neu starten' }).click()
  await expect.poll(() => shells().length).toBe(2)
  await expect(tabs(page)).toHaveText(['zsh'])
  await expect(ended).toHaveCount(0)
  await expect(input(page)).toBeFocused()
  await enter(page, 'echo again > again.txt')
  await written(join(folder, 'again.txt'), 'again\n')

  // With the keyboard, from the menu key on the tab.
  await enter(page, 'exit')
  await expect(tabs(page)).toHaveText(['zsh · beendet'])
  await tabs(page).first().focus()
  await page.keyboard.press('ContextMenu')
  const menu = page.getByRole('menu', { name: 'Aktionen für zsh' })
  await expect(menu.getByRole('menuitem')).toHaveText(['UmbenennenF2', 'Neu starten', 'Schließen'])
  await menu.getByRole('menuitem', { name: 'Neu starten' }).click()
  await expect.poll(() => shells().length).toBe(3)
  await expect(tabs(page)).toHaveText(['zsh'])
  await expect(input(page)).toBeFocused()
  expect(await questions(app)).toEqual([])
  expect(errors).toEqual([])
})

test('stays responsive while a program floods the terminal', async ({ terminals }) => {
  const { app, page, errors } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')
  await focusTerminal(page)
  const memory = (): Promise<number> =>
    app.evaluate(({ app: electronApp }) =>
      electronApp.getAppMetrics().reduce((sum, each) => sum + each.memory.workingSetSize, 0),
    )
  // In kilobytes.
  const before = await memory()

  await enter(page, 'yes flood')
  await expect.poll(() => screenText(page)).toContain('flood\nflood\nflood')
  for (let round = 0; round < 10; round++) {
    await page.waitForTimeout(300)
    const asked = Date.now()
    await page.evaluate(() => new Promise(requestAnimationFrame))
    expect(Date.now() - asked, 'the page still draws').toBeLessThan(1000)
  }
  // Without flow control, ten seconds of `yes` would pile up gigabytes; three would show.
  expect((await memory()) - before, 'memory in KB').toBeLessThan(500_000)

  // Output that is held back does not stand between Ctrl+C and the program.
  await page.keyboard.press('Control+c')
  await enter(page, 'print -r -- calm > calm.txt')
  await written(join(weather, 'calm.txt'), 'calm\n')
  await enter(page, 'seq 1 300000; print -r -- all-there > flood.txt')
  await written(join(weather, 'flood.txt'), 'all-there\n')
  await expect.poll(() => screenText(page)).toContain('\n299999\n300000\n')
  expect(errors).toEqual([])
})

test('lets a terminal that no view shows answer a program’s query from its handler', async ({
  terminals,
}) => {
  const { page, errors } = terminals
  const [weather = ''] = await openWithShell(terminals, 'weather')

  // What a domain with terminals of its own does (docs/architecture.md, "Terminal"): here with a
  // second shell, with a handler for OSC 7501, and without ever putting it on the page.
  await page.evaluate(() => {
    interface Terminal {
      parser: { registerOscHandler(code: number, handler: (data: string) => boolean): void }
    }
    interface Connection {
      id: string
      display: { terminal: { element?: HTMLElement } }
    }
    interface Stores {
      get(name: 'projects'): { activeId: string }
      get(name: 'terminal'): {
        connect(options: {
          start(id: string, size: { cols: number; rows: number }): Promise<{ title: string }>
          extend(context: { terminal: Terminal; send(data: string): void }): void
        }): Connection
      }
    }
    const root = document.querySelector('#app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Stores } } } }
    }
    const stores = root.__vue_app__.config.globalProperties.$pinia._s
    const project = stores.get('projects').activeId
    const connection = stores.get('terminal').connect({
      start: (id, size) => window.endurance.terminal.openShell(project, id, size),
      extend: ({ terminal, send }) =>
        terminal.parser.registerOscHandler(7501, (data) => {
          if (data === '?') send('\x1b]7501;yes\x1b\\')
          return true
        }),
    })
    ;(globalThis as unknown as { hidden: Connection }).hidden = connection
    // Typed before the shell runs, so it waits for it. The program asks for the OSC 7501
    // support and, right after, which terminal this is, and reads both answers up to the "c"
    // that ends the second one.
    const command =
      "stty -echo -icanon; printf '\\e]7501;?\\e\\\\\\e[c'; " +
      "read -r -d c answers; stty echo icanon; print -r -- ${(V)answers} > answers.txt\r"
    window.endurance.terminal.onData(({ id }) => {
      const state = globalThis as unknown as { typed?: boolean }
      if (id !== connection.id || state.typed) return
      state.typed = true
      setTimeout(() => window.endurance.terminal.write(id, command), 500)
    })
  })

  // The reply of the handler is first, then the one of xterm.js itself.
  await written(join(weather, 'answers.txt'), /^\^\[\]7501;yes\^\[\\\^\[\[\?[\d;]*\n$/)
  const opened = await page.evaluate(
    () =>
      (globalThis as unknown as { hidden: { display: { terminal: { element?: unknown } } } })
        .hidden.display.terminal.element !== undefined,
  )
  expect(opened, 'never on the page').toBe(false)
  await expect.poll(() => terminals.shells().length).toBe(2)
  expect(errors).toEqual([])
})

test('bundles the symbol font, loaded before the terminal opens, with its licenses', async ({
  terminals,
}) => {
  const { page, errors } = terminals
  await openWithShell(terminals, 'weather')

  const faces = await page.evaluate(() =>
    [...document.fonts]
      .filter((face) => /Symbols Nerd Font Mono|IBM Plex Mono/.test(face.family))
      .map((face) => ({ family: face.family.replaceAll('"', ''), status: face.status })),
  )
  expect(faces).toContainEqual({ family: 'Symbols Nerd Font Mono', status: 'loaded' })
  expect(faces.filter((face) => face.status !== 'loaded')).toEqual([])

  const licenses = resolve(__dirname, '../../out/renderer/licenses')
  expect(readFileSync(join(licenses, 'Symbols-Nerd-Font-LICENSE.txt'), 'utf8')).toContain(
    'The MIT License (MIT)',
  )
  expect(readFileSync(join(licenses, 'Symbols-Nerd-Font-README.md'), 'utf8')).toContain(
    'Icon sets',
  )
  expect(errors).toEqual([])
})

/** The area that has the focus, by the name of its test id. */
const focusedArea = (page: Page): Promise<string> =>
  page.evaluate(
    () =>
      document.activeElement?.closest('[data-testid^="area-"]')?.getAttribute('data-testid') ??
      'none',
  )

// IDE-167: Tab belongs to the program, and a terminal swallows Ctrl+letter, so these keys are
// what leads out of it without a mouse.
test('leaves the terminal by keyboard: F6 goes round the areas, Ctrl+Tab and Ctrl+PageDown switch tabs', async ({
  terminals,
}) => {
  const { page, errors } = terminals
  const [weather = '', sun = ''] = await openWithShell(terminals, 'weather', 'sun')
  writeFileSync(join(weather, 'a.txt'), 'a\n')
  writeFileSync(join(weather, 'b.txt'), 'b\n')
  await projectTab(page, 'weather').click()
  await focusTerminal(page)
  await expect(input(page)).toHaveAccessibleDescription(/F6/)

  // F6 leaves the terminal, goes through the window and comes back; Shift+F6 goes the same way back.
  // One round from the terminal, with the key, until the terminal has the focus again.
  const round = async (shortcut: string): Promise<string[]> => {
    const visited: string[] = []
    for (let step = 0; step < 12; step += 1) {
      await page.keyboard.press(shortcut)
      visited.push(await focusedArea(page))
      if (visited.at(-1) === 'area-terminal') break
    }
    return visited
  }
  // Areas that fill up while the window loads (the status bar) change the round; wait for it to rest.
  await expect
    .poll(async () => (await round('F6')).join(' > ') === (await round('F6')).join(' > '))
    .toBe(true)
  const forward = await round('F6')
  expect(forward.at(-1), `F6 comes back to the terminal: ${forward.join(' > ')}`).toBe('area-terminal')
  expect(forward[0]).not.toBe('area-terminal')
  expect(forward).toEqual(
    expect.arrayContaining(['area-claude', 'area-project-tabs', 'area-tool-rail', 'area-files']),
  )
  await expect(input(page)).toBeFocused()
  expect(await round('Shift+F6')).toEqual([...forward.slice(0, -1).reverse(), 'area-terminal'])

  // Ctrl+PageDown: the next project, and the cursor is in its terminal.
  await page.keyboard.press('Control+PageDown')
  await expect(projectTab(page, 'sun')).toHaveAttribute('aria-selected', 'true')
  await expect(input(page)).toBeFocused()
  await page.keyboard.press('Control+PageUp')
  await expect(projectTab(page, 'weather')).toHaveAttribute('aria-selected', 'true')
  await expect(input(page)).toBeFocused()
  expect(sun).not.toBe(weather)

  // Ctrl+Tab: the next file tab, from the terminal.
  const fileTabs = page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab')
  await page.getByRole('treeitem', { name: 'a.txt', exact: true }).click()
  await page.getByRole('treeitem', { name: 'b.txt', exact: true }).click()
  await expect(fileTabs).toHaveText(['a.txt', 'b.txt'])
  await expect(fileTabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await focusTerminal(page)
  await page.keyboard.press('Control+Tab')
  await expect(fileTabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  await focusTerminal(page)
  await page.keyboard.press('Control+Shift+Tab')
  await expect(fileTabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  expect(errors).toEqual([])
})

// IDE-166: what a screen reader finds. VoiceOver itself is not driven here.
test('names the input by its terminal, and follows the system and the menu for the screen reader mode', async ({
  terminals,
}) => {
  const { app, page, errors } = terminals
  await openWithShell(terminals, 'weather')
  await addTerminal(page).click()
  await expect(tabs(page)).toHaveText(['zsh', 'zsh 2'])
  await expect(input(page)).toHaveAccessibleName('Terminal-Eingabe: zsh 2')
  await tab(page, 'zsh').click()
  await expect(input(page)).toHaveAccessibleName('Terminal-Eingabe: zsh')

  const mirror = pane(page).locator('.xterm-accessibility')
  await expect(mirror).toHaveCount(0)

  // The system reports a screen reader: the terminals keep a text copy of their screen.
  const system = (on: boolean): Promise<void> =>
    app.evaluate(({ app: electron }, enabled) => {
      electron.emit('accessibility-support-changed', {}, enabled)
    }, on)
  await system(true)
  await expect(mirror).toHaveCount(2)
  await system(false)
  await expect(mirror).toHaveCount(0)

  // The menu item shows the mode, and a choice of it stands over the system.
  const menuItem = (): Promise<boolean | undefined> =>
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('screen-reader')?.checked)
  expect(await menuItem()).toBe(false)
  await clickMenu(app, 'screen-reader')
  await expect(mirror).toHaveCount(2)
  expect(await menuItem()).toBe(true)
  await system(false)
  await expect(mirror).toHaveCount(2)
  await clickMenu(app, 'screen-reader')
  await expect(mirror).toHaveCount(0)
  expect(await menuItem()).toBe(false)
  expect(errors).toEqual([])
})
