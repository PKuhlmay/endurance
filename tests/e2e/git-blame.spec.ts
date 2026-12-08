import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { createRepository, expect, git, openFolders, test, write } from './git-fixtures'
import type { Endurance } from './harness'
import { documentStart } from './platform'

/*
 * The blame column of the editor (IDE-84): who changed each line last, from the "Darstellung"
 * menu or the context menu of the tab, a click on an entry selects the commit in the history.
 */

const notes = 'one\ntwo\nthree\nfour\n'

/** "dd.mm.yy" of today, as the column writes the day of a commit made now. */
const today = new Date().toLocaleDateString('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
})

function commitAs(root: string, author: string, date: string, message: string): void {
  git(root, 'add', '--all')
  git(
    root,
    'commit',
    '--quiet',
    `--author=${author} <${author.toLowerCase()}@example.invalid>`,
    `--date=${date}`,
    `--message=${message}`,
  )
}

/**
 * "init" by Test (now), then Grace shouting the second line on 14 Nov 2023, then `fillers` empty
 * commits on top, so that "init" is further down than the first page of the history.
 */
function history(endurance: Endurance, fillers = 0): string {
  const root = createRepository(endurance, 'weather', {
    'notes.txt': notes,
    'other.txt': 'x\n',
    'package.json': '{\n  "scripts": {\n    "dev": "echo dev"\n  }\n}\n',
  })
  write(root, 'notes.txt', 'one\nTWO\nthree\nfour\n')
  commitAs(root, 'Grace', '2023-11-14T12:00:00+0000', 'Shout the second line')
  for (let index = 1; index <= fillers; index++) {
    git(root, 'commit', '--quiet', '--allow-empty', `--message=filler ${index}`)
  }
  return root
}

const treeRow = (page: Page, name: string): Locator =>
  page
    .getByTestId('area-files')
    .getByRole('treeitem', { name: new RegExp(`^${name.replace(/\./g, '\\.')}( |,|$)`) })
const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })

async function openFile(page: Page, name: string): Promise<void> {
  await treeRow(page, name).click()
  await expect(code(page, name)).toBeVisible()
}

const fileTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab', {
    name: new RegExp(`^${name.replace(/\./g, '\\.')}( \\(nicht gespeichert\\))?$`),
  })

const column = (page: Page): Locator => page.locator('.cm-blameGutter').filter({ visible: true })
const entries = (page: Page): Locator => page.locator('.cm-blame').filter({ visible: true })
/** What each entry says: the day and the author on the first line of a commit, else nothing. */
const entryTexts = (page: Page): Promise<string[]> =>
  entries(page).evaluateAll((all) => all.map((entry) => entry.textContent ?? ''))
const top = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => element.getBoundingClientRect().top)

/** The "Darstellung" item, as the main process has it. */
const blameItem = (app: ElectronApplication): Promise<{ label: string; enabled: boolean } | null> =>
  app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('toggle-blame')
    return item ? { label: item.label, enabled: item.enabled } : null
  })
async function chooseBlameItem(app: ElectronApplication): Promise<void> {
  // The page tells the menu what it may do a moment after the file is in front.
  await expect.poll(async () => (await blameItem(app))?.enabled).toBe(true)
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('toggle-blame')?.click()
  })
}

const tabMenuItem = (page: Page, name: string): Locator =>
  page.getByRole('menu').getByRole('menuitem', { name, exact: true })

const log = (page: Page): Locator => page.getByTestId('area-git-log')
const logRow = (page: Page, subject: string): Locator =>
  log(page)
    .getByRole('listbox', { name: 'Commits' })
    .getByRole('option')
    .filter({ has: page.locator('[data-subject]', { hasText: new RegExp(`^${subject}$`) }) })

test('shows who changed each line last, from the menu, with a tooltip', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = history(endurance)
  await openFolders(endurance, root)
  await openFile(page, 'notes.txt')

  // Offered for a committed file, and not drawn yet.
  await expect.poll(() => blameItem(app)).toEqual({ label: 'Blame anzeigen', enabled: true })
  await expect(column(page)).toHaveCount(0)

  await chooseBlameItem(app)

  // Left of the text: the day and the author, once per run of lines of one commit.
  await expect(column(page)).toBeVisible()
  await expect(page.getByLabel('Git Blame')).toHaveCount(1)
  await expect.poll(() => entryTexts(page)).toEqual([`${today} Test`, '14.11.23 Grace', `${today} Test`, ''])
  await expect.poll(() => blameItem(app)).toEqual({ label: 'Blame ausblenden', enabled: true })

  // Each entry stands at its own line.
  const lineOf = (text: string): Locator => code(page, 'notes.txt').locator('.cm-line', { hasText: text })
  expect(await top(entries(page).nth(1))).toBeCloseTo(await top(lineOf('TWO')), 0)
  expect(await top(entries(page).nth(2))).toBeCloseTo(await top(lineOf('three')), 0)

  // The tooltip: short id, author, date with time, and the first line of the message.
  const grace = git(root, 'rev-parse', '--short=7', 'HEAD')
  await expect(entries(page).nth(1)).toHaveAttribute(
    'title',
    new RegExp(`^${grace} · Grace · 14\\.11\\.2023, \\d{2}:\\d{2}\\nShout the second line$`),
  )
  // The gutters are hidden from screen readers by CodeMirror, like the line numbers.
  await expect(entries(page).nth(1)).toHaveAttribute(
    'aria-label',
    new RegExp(`^Blame: Grace, 14\\.11\\.2023, \\d{2}:\\d{2}, Commit ${grace}: Shout the second line$`),
  )

  // And away again.
  await chooseBlameItem(app)
  await expect(column(page)).toHaveCount(0)
  await expect.poll(() => blameItem(app)).toEqual({ label: 'Blame anzeigen', enabled: true })
  expect(errors).toEqual([])
})

test('a click on an entry selects the commit in the history and scrolls it into sight', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = history(endurance, 130)
  await openFolders(endurance, root)
  await openFile(page, 'notes.txt')
  await chooseBlameItem(app)
  await expect(entries(page)).toHaveCount(4)

  // "init" is the 132nd commit: the history has read the first page only.
  await expect(logRow(page, 'init')).toHaveCount(0)
  await entries(page).first().click()

  await expect(logRow(page, 'init')).toHaveAttribute('aria-selected', 'true')
  await expect(logRow(page, 'init')).toBeInViewport()
  await expect(log(page).getByTestId('git-log-detail')).toBeVisible()
  const init = git(root, 'rev-parse', '--short=7', 'HEAD~131')
  await expect(log(page).getByTestId('git-log-detail')).toContainText(init)

  // A commit that is in sight already is selected as well.
  await entries(page).nth(1).click()
  await expect(logRow(page, 'Shout the second line')).toHaveAttribute('aria-selected', 'true')
  await expect(logRow(page, 'Shout the second line')).toBeInViewport()
  expect(errors).toEqual([])
})

test('shows the history again when it is hidden', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = history(endurance)
  await openFolders(endurance, root)
  await openFile(page, 'notes.txt')
  await chooseBlameItem(app)
  await expect(entries(page)).toHaveCount(4)

  const toggle = page.getByTestId('toggle-git-log')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(log(page)).toBeHidden()

  await entries(page).nth(1).click()

  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(logRow(page, 'Shout the second line')).toHaveAttribute('aria-selected', 'true')
  await expect(logRow(page, 'Shout the second line')).toBeInViewport()
  expect(errors).toEqual([])
})

test('leaves lines empty that are not committed yet, also unsaved ones, and follows the state', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = history(endurance)
  await openFolders(endurance, root)
  await openFile(page, 'notes.txt')
  await chooseBlameItem(app)
  await expect.poll(() => entryTexts(page)).toEqual([`${today} Test`, '14.11.23 Grace', `${today} Test`, ''])

  // Unsaved text on the first line: it has no author, the others keep theirs and their place.
  await code(page, 'notes.txt').focus()
  await page.keyboard.press(documentStart)
  await page.keyboard.type('X')
  await expect(fileTab(page, 'notes.txt')).toContainText('nicht gespeichert')
  await expect.poll(() => entryTexts(page)).toEqual(['14.11.23 Grace', `${today} Test`, ''])
  const lineOf = (text: string): Locator => code(page, 'notes.txt').locator('.cm-line', { hasText: text })
  expect(await top(entries(page).first())).toBeCloseTo(await top(lineOf('TWO')), 0)

  // A line break after the "X" splits the line: "one" is committed text on a line of its own.
  // Everything below moves down with the text, at once and after blame has been read again.
  await page.keyboard.press('Enter')
  await expect
    .poll(() => entryTexts(page))
    .toEqual([`${today} Test`, '14.11.23 Grace', `${today} Test`, ''])
  expect(await top(entries(page).nth(1))).toBeCloseTo(await top(lineOf('TWO')), 0)

  // Saved, it is still no commit's.
  await page.keyboard.press('ControlOrMeta+s')
  await expect(fileTab(page, 'notes.txt')).not.toContainText('nicht gespeichert')
  await expect
    .poll(() => entryTexts(page))
    .toEqual([`${today} Test`, '14.11.23 Grace', `${today} Test`, ''])

  // Committed outside of the app: the column reads again, and the first line is Ada's.
  commitAs(root, 'Ada', '2024-01-02T12:00:00+0000', 'Mark the first line')
  await expect
    .poll(() => entryTexts(page))
    .toEqual(['02.01.24 Ada', `${today} Test`, '14.11.23 Grace', `${today} Test`, ''])
  expect(errors).toEqual([])
})

test('is chosen per tab and forgotten with the tab', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = history(endurance)
  await openFolders(endurance, root)
  await openFile(page, 'notes.txt')
  await openFile(page, 'other.txt')
  await chooseBlameItem(app)
  await expect(column(page)).toBeVisible()

  await fileTab(page, 'notes.txt').click()
  await expect(column(page)).toHaveCount(0)
  await expect.poll(() => blameItem(app)).toEqual({ label: 'Blame anzeigen', enabled: true })
  await fileTab(page, 'other.txt').click()
  await expect(column(page)).toBeVisible()
  await expect.poll(() => blameItem(app)).toEqual({ label: 'Blame ausblenden', enabled: true })

  // Closed and opened again, the tab starts without it.
  await fileTab(page, 'other.txt').click({ button: 'right' })
  await tabMenuItem(page, 'Schließen').click()
  await openFile(page, 'other.txt')
  await expect(column(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('is in the context menu of the file tab, and there only active where blame can be shown', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = history(endurance)
  write(root, 'draft.txt', 'not committed\n')
  await openFolders(endurance, root)
  await openFile(page, 'notes.txt')
  await openFile(page, 'draft.txt')

  // A file that no commit has: disabled in the tab's menu and in "Darstellung".
  await fileTab(page, 'draft.txt').click({ button: 'right' })
  await expect(tabMenuItem(page, 'Blame anzeigen')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect.poll(() => blameItem(app)).toEqual({ label: 'Blame anzeigen', enabled: false })

  // For the file of the tab that is clicked, not the one in front.
  await fileTab(page, 'notes.txt').click({ button: 'right' })
  await expect(tabMenuItem(page, 'Blame anzeigen')).toBeEnabled()
  await tabMenuItem(page, 'Blame anzeigen').click()
  await expect(column(page)).toHaveCount(0)
  await fileTab(page, 'notes.txt').click()
  await expect(column(page)).toBeVisible()

  await fileTab(page, 'notes.txt').click({ button: 'right' })
  await expect(tabMenuItem(page, 'Blame ausblenden')).toBeEnabled()
  await tabMenuItem(page, 'Blame ausblenden').click()
  await expect(column(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('goes with the git tint and the play icons, and takes its colors from the tokens', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = history(endurance)
  write(root, 'package.json', '{\n  "scripts": {\n    "dev": "echo dev",\n    "new": "echo new"\n  }\n}\n')
  await openFolders(endurance, root)
  await openFile(page, 'package.json')
  await chooseBlameItem(app)
  await expect(entries(page).first()).toBeVisible()

  // Play icon, line numbers, blame column, text: from left to right.
  await expect(page.locator('.cm-runScript').filter({ visible: true })).toHaveCount(2)
  await expect(page.locator('.cm-gitLine').filter({ visible: true }).first()).toBeVisible()
  const left = (locator: Locator): Promise<number> =>
    locator.evaluate((element) => element.getBoundingClientRect().left)
  const xs = [
    await left(page.locator('.cm-runGutter').filter({ visible: true })),
    await left(page.locator('.cm-lineNumbers').filter({ visible: true })),
    await left(column(page)),
    await left(page.locator('.cm-content').filter({ visible: true })),
  ]
  expect(xs).toEqual([...xs].sort((a, b) => a - b))
  expect(new Set(xs).size).toBe(4)

  const color = (): Promise<string> =>
    entries(page).first().evaluate((entry) => getComputedStyle(entry).color)
  // --color-text-muted, light and dark.
  expect(await color()).toBe('rgb(88, 97, 116)')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(color).toBe('rgb(163, 163, 163)')
  expect(errors).toEqual([])
})
