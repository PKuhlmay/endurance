import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  addSession,
  anotherSession,
  expect,
  input,
  isAlive,
  nameField,
  openSession,
  pane,
  projectTab,
  shownTerminal,
  tab,
  tabs,
  terminalState,
  test,
} from './claude-fixtures'
import { endingOf, fakeStarts, installFakeClaude, lastSize, typedInto } from './fake-claude'
import { answerQuestions, clickMenu, keep, proceed, questions } from './harness'
import { wordLeft } from './platform'

test('starts no session by itself; the user starts claude in the project folder', async ({
  claudes,
}) => {
  const { page, errors, tempDir } = claudes
  const [weather = ''] = await claudes.openProjects('weather')
  await expect(pane(page)).toContainText('Noch keine Claude-Sitzung.')
  // The shell of the project runs by now, so the environment has been read.
  await expect(page.getByRole('tab', { name: 'zsh', exact: true })).toBeVisible()
  await expect(tabs(page)).toHaveCount(0)
  expect(fakeStarts(tempDir)).toEqual([])

  await pane(page).getByRole('button', { name: 'Sitzung starten' }).click()

  const [start] = await claudes.started(1)
  await expect(tabs(page)).toHaveText(['Sitzung 1'])
  await expect(input(page)).toBeFocused()
  expect(start?.cwd).toBe(weather)
  expect(start?.args).toEqual([
    '--session-id',
    expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    '--settings',
    expect.stringMatching(/\/claude-hooks\/\d+-[0-9a-f]{8}\/[0-9a-f]{16}\.json$/),
  ])
  // Nothing of the Claude session that launched the app, all of what the profile sets.
  const claudeVariables = Object.keys(start?.env ?? {}).filter((name) => name.startsWith('CLAUDE'))
  expect(claudeVariables).toEqual(['CLAUDE_CONFIG_DIR'])
  expect(start?.env).toMatchObject({
    CLAUDE_CONFIG_DIR: join(tempDir, 'claude-config'),
    TERM: 'xterm-256color',
    TERM_PROGRAM: 'Endurance',
  })
  expect(start?.env.GIT_EDITOR).toBeUndefined()
  // Drawn on the alternate screen, in the size that the column gives it.
  const pid = start?.pid ?? 0
  await expect.poll(async () => (await terminalState(page)).text).toContain('Fake Claude ')
  await expect.poll(async () => (await terminalState(page)).size).toBe(lastSize(tempDir, pid))
  const { size } = await terminalState(page)
  expect(size).not.toBe('80x24')
  expect(errors).toEqual([])
})

test('passes the keys of claude on, and pastes text as one piece', async ({ claudes }) => {
  const { page, errors, tempDir } = claudes
  const [, { pid }] = await openSession(claudes)
  let expected = ''
  const keys: [string, string][] = [
    ['Shift+Enter', '\x1b\r'],
    ['Alt+Enter', '\x1b\r'],
    ['Enter', '\r'],
    ['Escape', '\x1b'],
    ['Control+c', '\x03'],
    ['Control+r', '\x12'],
    // What claude takes an image from the clipboard with.
    ['Control+v', '\x16'],
    ['Control+p', '\x10'],
    ['Control+w', '\x17'],
    ['Tab', '\t'],
    ['Shift+Tab', '\x1b[Z'],
    [wordLeft, '\x1bb'],
  ]
  for (const [key, sends] of keys) {
    await page.keyboard.press(key)
    expected += sends
    await expect.poll(() => typedInto(tempDir, pid), { message: key }).toBe(expected)
    await expect(input(page), key).toBeFocused()
  }

  // The event that "Einfügen" (⌘V) of the Edit menu causes, with data of its own: the
  // clipboard of the user stays as it is.
  await input(page).evaluate((textarea) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'two\nlines')
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }))
  })
  expected += '\x1b[200~two\rlines\x1b[201~'
  await expect.poll(() => typedInto(tempDir, pid)).toBe(expected)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('gives claude the new size when the column is dragged', async ({ claudes }) => {
  const { page, errors, tempDir } = claudes
  const [, { pid }] = await openSession(claudes)
  // Both sizes are read in every round: claude may not have written its latest one yet.
  const inStep = async (): Promise<string> => {
    const { size, text } = await terminalState(page)
    const claude = lastSize(tempDir, pid)
    if (size !== claude) return `terminal ${size}, claude ${claude}`
    return text.includes(`Fake Claude ${claude}`) ? 'in step' : `not drawn at ${claude}`
  }
  await expect.poll(inStep).toBe('in step')
  const before = lastSize(tempDir, pid)
  const columns = (size: string): number => Number(size.split('x')[0])
  const separator = page.getByRole('separator', { name: 'Breite der rechten Spalte' })
  const box = await separator.boundingBox()
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2
  const y = (box?.y ?? 0) + 100

  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 150, y, { steps: 10 })
  await page.mouse.up()

  await expect.poll(() => columns(lastSize(tempDir, pid))).toBeGreaterThan(columns(before) + 10)
  await expect.poll(inStep).toBe('in step')
  expect(errors).toEqual([])
})

test('runs several sessions per project, which go on in the background', async ({ claudes }) => {
  const { page, errors, tempDir } = claudes
  // The first one comes to the front.
  const [cash = '', weather = ''] = await claudes.openProjects('cash', 'weather')
  await addSession(page).click()
  const [one] = await claudes.started(1)
  await expect(input(page)).toBeFocused()
  const two = await anotherSession(claudes, 2)
  await expect(tabs(page)).toHaveText(['Sitzung 1', 'Sitzung 2'])
  expect(one?.args[1]).not.toBe(two.args[1])

  await page.keyboard.type('second')
  await tab(page, 'Sitzung 1').click()
  await expect(input(page)).toBeFocused()
  await page.keyboard.type('first')
  await expect.poll(() => typedInto(tempDir, one?.pid ?? 0)).toBe('first')
  await expect.poll(() => typedInto(tempDir, two.pid)).toBe('second')

  await projectTab(page, 'weather').click()
  await expect(pane(page)).toContainText('Noch keine Claude-Sitzung.')
  const other = await anotherSession(claudes, 3)
  await expect(tabs(page)).toHaveText(['Sitzung 1'])
  expect([one?.cwd, two.cwd, other.cwd]).toEqual([cash, cash, weather])
  expect([one?.pid ?? 0, two.pid, other.pid].map(isAlive)).toEqual([true, true, true])

  await projectTab(page, 'cash').click()
  await expect(tabs(page)).toHaveText(['Sitzung 1', 'Sitzung 2'])
  await expect(tab(page, 'Sitzung 1')).toHaveAttribute('aria-selected', 'true')
  expect(errors).toEqual([])
})

test('renames a session by double click and by keyboard', async ({ claudes }) => {
  const { app, page, errors, tempDir } = claudes
  const [, { pid }] = await openSession(claudes)
  await anotherSession(claudes, 2)

  await tab(page, 'Sitzung 1').dblclick()
  await expect(nameField(page)).toBeFocused()
  await expect(nameField(page)).toHaveValue('Sitzung 1')
  // The name is selected, so typing replaces it.
  await page.keyboard.type('Diagramme')
  await page.keyboard.press('Enter')
  await expect(tabs(page)).toHaveText(['Diagramme', 'Sitzung 2'])
  await expect(tab(page, 'Diagramme')).toBeFocused()
  // Neither the name nor the keys went to claude.
  expect(typedInto(tempDir, pid)).toBe('')

  // On the tabs: arrows choose, F2 renames, Escape leaves the name.
  await page.keyboard.press('ArrowRight')
  await expect(tab(page, 'Sitzung 2')).toBeFocused()
  await expect(tab(page, 'Sitzung 2')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('F2')
  await page.keyboard.type('nein')
  await page.keyboard.press('Escape')
  await expect(tabs(page)).toHaveText(['Diagramme', 'Sitzung 2'])
  await expect(tab(page, 'Sitzung 2')).toBeFocused()

  await page.keyboard.press('F2')
  await nameField(page).fill('   ')
  await page.keyboard.press('Enter')
  await expect(tabs(page)).toHaveText(['Diagramme', 'Sitzung 2'])

  // Leaving the field keeps the name.
  await page.keyboard.press('F2')
  await nameField(page).fill('Tests')
  await addSession(page).focus()
  await expect(tabs(page)).toHaveText(['Diagramme', 'Tests'])

  // The questions use the new name.
  await answerQuestions(app, keep)
  await pane(page).getByTitle('Tests schließen').click()
  await expect
    .poll(() => questions(app))
    .toEqual([
      [
        'Claude-Sitzung schließen?',
        '„Tests“ läuft noch. Claude wird dabei beendet, die Sitzung wird nicht wiederhergestellt.',
      ],
    ])
  expect(errors).toEqual([])
})

test('has a menu on the session tabs, a panel for them, and a word on the copy button (IDE-176)', async ({
  claudes,
}) => {
  const { app, page, errors } = claudes
  await openSession(claudes)
  await anotherSession(claudes, 2)

  // Every tab is tied to the one panel, which the session in front names.
  const panel = pane(page).getByRole('tabpanel')
  await expect(panel).toBeVisible()
  const id = await panel.getAttribute('id')
  await expect(tab(page, 'Sitzung 1')).toHaveAttribute('aria-controls', id ?? 'no id')
  await expect(panel).toHaveAccessibleName('Sitzung 2')

  // The fork sign has its word.
  const copy = pane(page).getByRole('button', { name: 'Neue Sitzung in eigener Kopie' })
  await expect(copy).toHaveText('⑂ Kopie')

  // The context menu: with the mouse, and with the key of the menu on a tab.
  await tab(page, 'Sitzung 1').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Aktionen für Sitzung 1' })
  await expect(menu.getByRole('menuitem')).toHaveText(['UmbenennenF2', 'Schließen'])
  await menu.getByRole('menuitem', { name: 'Umbenennen' }).click()
  await expect(nameField(page)).toBeFocused()
  await nameField(page).fill('Diagramme')
  await nameField(page).press('Enter')
  await expect(tabs(page)).toHaveText(['Diagramme', 'Sitzung 2'])
  await expect(tab(page, 'Diagramme')).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu', { name: 'Aktionen für Diagramme' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tab(page, 'Diagramme')).toBeFocused()

  // The bare Backspace closes nothing and asks nothing.
  await answerQuestions(app, keep)
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(500)
  expect(await questions(app)).toEqual([])
  await expect(tabs(page)).toHaveCount(2)
  expect(errors).toEqual([])
})

test('asks before closing a session, and gives claude the time to save', async ({ claudes }) => {
  const { app, page, errors, tempDir } = claudes
  const [weather, { pid }] = await openSession(claudes)
  writeFileSync(join(weather, 'a.txt'), 'a\n')
  const fileTabs = page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab')
  await page.getByRole('treeitem', { name: 'a.txt' }).click()
  await expect(fileTabs).toHaveText(['a.txt'])
  await shownTerminal(page).click()
  await expect(input(page)).toBeFocused()
  await answerQuestions(app, keep)
  const question = [
    'Claude-Sitzung schließen?',
    '„Sitzung 1“ läuft noch. Claude wird dabei beendet, die Sitzung wird nicht wiederhergestellt.',
  ]

  await pane(page).getByTitle('Sitzung 1 schließen').click()
  await expect.poll(() => questions(app)).toEqual([question])
  // ⌘W in this column is for the session.
  await clickMenu(app, 'close-file-tab')
  await expect.poll(() => questions(app)).toEqual([question, question])
  await expect(tabs(page)).toHaveText(['Sitzung 1'])
  expect(isAlive(pid)).toBe(true)
  expect(endingOf(tempDir, pid)).toEqual([])

  await answerQuestions(app, proceed)
  await clickMenu(app, 'close-file-tab')

  await expect(tabs(page)).toHaveCount(0)
  await expect(addSession(page)).toBeFocused()
  await expect.poll(() => endingOf(tempDir, pid)).toEqual(['hangup', 'saved'])
  await expect.poll(() => isAlive(pid)).toBe(false)
  // The cursor is still in the column: the file stays.
  await clickMenu(app, 'close-file-tab')
  await expect(fileTabs).toHaveText(['a.txt'])
  expect(errors).toEqual([])
})

test('keeps a session whose claude has ended, and closes it without a question', async ({
  claudes,
}) => {
  const { app, page, errors } = claudes
  await openSession(claudes)
  await answerQuestions(app, keep)

  await page.keyboard.type('!')

  await expect(tabs(page)).toHaveText(['Sitzung 1 · beendet (Code 3)'])
  await expect
    .poll(async () => (await terminalState(page)).text)
    .toContain('[Prozess beendet (Code 3)]')
  await pane(page).getByTitle('Sitzung 1 schließen').click()
  await expect(tabs(page)).toHaveCount(0)
  expect(await questions(app)).toEqual([])
  expect(errors).toEqual([])
})

test('asks one question for a project with two sessions and a terminal job', async ({
  claudes,
}) => {
  const { app, page, errors, tempDir } = claudes
  const [weather, one] = await openSession(claudes)
  const two = await anotherSession(claudes, 2)
  const terminal = page.getByTestId('terminal-pane').filter({ visible: true }).locator('.xterm')
  await terminal.click()
  await page.keyboard.type("sh -c 'echo $$ > job.pid; exec sleep 321'")
  await page.keyboard.press('Enter')
  const pidFile = join(weather, 'job.pid')
  await expect
    .poll(() => (existsSync(pidFile) ? readFileSync(pidFile, 'utf8') : ''))
    .toMatch(/^\d+\n$/)
  const job = Number(readFileSync(pidFile, 'utf8'))
  const processes = [one.pid, two.pid, job]
  const close = page.getByTitle('weather schließen')
  await answerQuestions(app, keep)

  await close.click()

  const question = [
    '„weather“ schließen?',
    'Im Terminal läuft noch „sleep“. Der Prozess wird dabei beendet.\n\n' +
      '2 Claude-Sitzungen laufen noch: „Sitzung 1“, „Sitzung 2“. ' +
      'Sie werden dabei beendet und nicht wiederhergestellt.',
  ]
  await expect.poll(() => questions(app)).toEqual([question])
  await expect(tabs(page)).toHaveCount(2)
  expect(processes.map(isAlive)).toEqual([true, true, true])

  await answerQuestions(app, proceed)
  await close.click()

  await expect(page.getByTestId('start-screen')).toBeVisible()
  for (const { pid } of [one, two]) {
    await expect.poll(() => endingOf(tempDir, pid)).toEqual(['hangup', 'saved'])
  }
  await expect.poll(() => processes.filter(isAlive)).toEqual([])
  expect(await questions(app)).toHaveLength(2)
  expect(errors).toEqual([])
})

test('asks before a reload, and the new page resumes the sessions', async ({ claudes }) => {
  const { app, page, tempDir } = claudes
  const [, { pid, args }] = await openSession(claudes)
  await answerQuestions(app, keep)

  await clickMenu(app, 'reload')

  await expect.poll(() => questions(app)).toEqual([
    [
      'Fenster neu laden?',
      'Die Claude-Sitzung „Sitzung 1“ (weather) läuft noch. ' +
        'Sie wird dabei beendet und danach fortgesetzt.',
    ],
  ])
  await expect(tabs(page)).toHaveText(['Sitzung 1'])
  expect(isAlive(pid)).toBe(true)

  await answerQuestions(app, proceed)
  const loaded = page.waitForEvent('load')
  await clickMenu(app, 'reload')
  await loaded

  const [, resumed] = await claudes.started(2)
  // Not before the old one has saved: both work on the same conversation.
  expect(endingOf(tempDir, pid)).toEqual(['hangup', 'saved'])
  expect(resumed?.args.slice(0, 2)).toEqual(['--resume', args[1]])
  await expect(tabs(page)).toHaveText(['Sitzung 1'])
  await anotherSession(claudes, 3)
  await expect(tabs(page)).toHaveText(['Sitzung 1', 'Sitzung 2'])
})

test('asks once before closing the window or quitting, and then ends claude', async ({
  claudes,
}) => {
  const { app, page, tempDir } = claudes
  const [, one] = await openSession(claudes)
  const two = await anotherSession(claudes, 2)
  const processes = [one.pid, two.pid]
  // From now on they ignore the hangup, so the app has to kill them.
  appendFileSync(join(tempDir, 'ignore-hangup'), '')
  await answerQuestions(app, keep)
  const question = [
    'Endurance beenden?',
    '2 Claude-Sitzungen laufen noch: „Sitzung 1“ (weather), „Sitzung 2“ (weather). ' +
      'Sie werden dabei beendet und beim nächsten Start fortgesetzt.',
  ]

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
  await expect.poll(() => questions(app)).toEqual([question])
  await app.evaluate(({ app: electronApp }) => {
    setTimeout(() => electronApp.quit(), 0)
  })
  await expect.poll(() => questions(app)).toEqual([question, question])
  await expect(tabs(page)).toHaveCount(2)
  expect(processes.map(isAlive)).toEqual([true, true])

  await answerQuestions(app, proceed)
  const asked = Date.now()
  await app.close()

  // The hangup first, and time to react to it, before they are killed.
  expect(Date.now() - asked).toBeGreaterThan(4500)
  for (const pid of processes) expect(endingOf(tempDir, pid)).toEqual(['hangup'])
  await expect.poll(() => processes.filter(isAlive)).toEqual([])
})

test.describe('without claude', () => {
  test.use({ installed: false })

  test('says that it is not installed, and finds it on a retry', async ({ claudes }) => {
    const { page, errors, tempDir } = claudes
    await claudes.openProjects('weather')
    const notice = pane(page).getByTestId('claude-not-installed')

    await pane(page).getByRole('button', { name: 'Sitzung starten' }).click()

    await expect(notice).toContainText('Claude Code ist nicht installiert')
    await expect(tabs(page)).toHaveCount(0)
    await notice.getByRole('button', { name: 'Erneut versuchen' }).click()
    // Until that attempt is over. The notice stays up during it, and it reads the profile: it
    // would find the claude that is installed next.
    await expect(pane(page).getByTestId('claude-creating')).toHaveCount(0)
    await expect(notice).toContainText('Claude Code ist nicht installiert')

    // Installed now, into a folder that only now gets into the PATH of the profile.
    const later = join(tempDir, 'later')
    installFakeClaude(tempDir, later)
    appendFileSync(join(tempDir, 'zsh', '.zshrc'), `export PATH='${later}':$PATH\n`)
    await notice.getByRole('button', { name: 'Erneut versuchen' }).click()

    await claudes.started(1)
    await expect(tabs(page)).toHaveText(['Sitzung 1'])
    await expect(notice).toHaveCount(0)
    await expect(input(page)).toBeFocused()
    expect(errors).toEqual([])
  })
})

// IDE-167 and IDE-166: a session is a terminal too, and has to be left and named like one.
test('leaves a Claude session with F6, and names its input by the session', async ({ claudes }) => {
  const { page, errors } = claudes
  await openSession(claudes)
  await expect(input(page)).toHaveAccessibleName('Terminal-Eingabe: Sitzung 1')
  await expect(input(page)).toHaveAccessibleDescription(/F6/)

  await page.keyboard.press('F6')
  await expect(input(page)).not.toBeFocused()
  await expect(page.locator(':focus')).not.toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement?.closest('[data-testid^="area-"]')?.getAttribute('data-testid'))).not.toBe('area-claude')

  await page.keyboard.press('Shift+F6')
  await expect(input(page)).toBeFocused()
  expect(errors).toEqual([])
})
