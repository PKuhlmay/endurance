import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import { createRepository, expect, git, openFolders, test, write } from './git-fixtures'
import type { Endurance } from './harness'
import { documentStart } from './platform'

const branchButton = (page: Page): Locator => page.getByTestId('git-branch')
const picker = (page: Page): Locator => page.getByTestId('branch-picker')
const options = (page: Page): Locator => picker(page).getByRole('option')
const filter = (page: Page): Locator => picker(page).getByRole('combobox', { name: 'Zweig suchen' })
const newName = (page: Page): Locator => picker(page).getByRole('textbox', { name: 'Neuer Zweig' })
const failure = (page: Page): Locator => picker(page).getByTestId('branch-failure')
const head = (root: string): string => git(root, 'rev-parse', '--abbrev-ref', 'HEAD')

const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
const unsavedTab = (page: Page, name: string): Locator =>
  page.getByRole('tab', { name: `${name} (nicht gespeichert)`, exact: true })
const diskNotice = (page: Page): Locator => page.getByTestId('disk-notice').filter({ visible: true })

const base = {
  'a.txt': 'a: main\n',
  'b.txt': 'b: main\n',
  'c.txt': 'c: main\n',
}

/** Waits until the list is there: typing into the filter before that finds nothing. */
const listLoaded = (page: Page): Promise<void> =>
  expect(options(page).first()).toBeVisible()

/** A branch that has its own version of the files, and back on main. */
function branchWith(root: string, name: string, files: Record<string, string>): void {
  git(root, 'switch', '--quiet', '--create', name)
  for (const [path, content] of Object.entries(files)) write(root, path, content)
  git(root, 'commit', '--quiet', '--all', '--message', name)
  git(root, 'switch', '--quiet', 'main')
}

/** `origin` with a branch that only the remote has. */
function addRemoteBranch(endurance: Endurance, root: string, name: string): void {
  const bare = endurance.createFolder('origin.git')
  git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
  git(root, 'remote', 'add', 'origin', bare)
  git(root, 'push', '--quiet', 'origin', 'main')
  branchWith(root, name, { 'a.txt': `a: ${name}\n` })
  git(root, 'push', '--quiet', 'origin', name)
  git(root, 'branch', '--quiet', '--delete', '--force', name)
  git(root, 'fetch', '--quiet', 'origin')
}

async function openFile(page: Page, name: string): Promise<Locator> {
  await page.getByRole('treeitem', { name, exact: true }).click()
  const editor = code(page, name)
  await expect(editor).toBeVisible()
  return editor
}

/** Types at the very start of a file, which leaves it unsaved. */
async function typeInto(page: Page, name: string, text: string): Promise<void> {
  const editor = await openFile(page, name)
  await editor.focus()
  await page.keyboard.press(documentStart)
  await page.keyboard.type(text)
  await expect(unsavedTab(page, name)).toBeVisible()
}

test('lists the branches, marks the one of a copy, and switches with the keyboard alone', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  branchWith(root, 'feature/alpha', { 'a.txt': 'a: alpha\n' })
  branchWith(root, 'feature/beta', { 'a.txt': 'a: beta\n' })
  addRemoteBranch(endurance, root, 'from-origin')
  git(root, 'worktree', 'add', '--quiet', join(endurance.tempDir, 'copies', 'fix-login'), '-b', 'claude/fix-login')
  await openFolders(endurance, root)
  await expect(branchButton(page)).toHaveText('main')

  await branchButton(page).click()

  await expect(picker(page)).toBeVisible()
  await expect(filter(page)).toBeFocused()
  await expect(options(page)).toHaveText([
    /^claude\/fix-login\s*in „fix-login“ ausgecheckt\s*$/,
    /^feature\/alpha\s*$/,
    /^feature\/beta\s*$/,
    /^main\s*ausgecheckt\s*$/,
    /^origin\/from-origin\s*legt lokalen Zweig an\s*$/,
  ])
  await expect(options(page).first()).toHaveAttribute('aria-disabled', 'true')
  await expect(options(page).filter({ hasText: /^main/ })).toHaveAttribute('aria-current', 'true')

  // A branch of a copy cannot be switched to: it says so, and nothing changes.
  await filter(page).fill('login')
  await expect(options(page)).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(failure(page)).toContainText('in einer anderen Kopie ausgecheckt')
  expect(head(root)).toBe('main')

  // Filter, arrows, Return.
  await filter(page).fill('FEATURE')
  await expect(options(page)).toHaveText(['feature/alpha', 'feature/beta'])
  await page.keyboard.press('ArrowDown')
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')

  await expect(picker(page)).toHaveCount(0)
  await expect(branchButton(page)).toHaveText('feature/beta')
  await expect(branchButton(page)).toBeFocused()
  expect(head(root)).toBe('feature/beta')

  // The shortcut opens it again; a branch of the remote gets a local one that tracks it.
  await page.keyboard.press('ControlOrMeta+Shift+B')
  await expect(filter(page)).toBeFocused()
  await listLoaded(page)
  await filter(page).fill('from-origin')
  await page.keyboard.press('Enter')
  await expect(branchButton(page)).toHaveText('from-origin')
  expect(head(root)).toBe('from-origin')
  expect(git(root, 'rev-parse', '--abbrev-ref', 'from-origin@{upstream}')).toBe('origin/from-origin')
  expect(errors).toEqual([])
})

test('creates a branch at the current HEAD from its own field, and refuses bad names', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  write(root, 'b.txt', 'b: edited\n')
  const commit = git(root, 'rev-parse', 'HEAD')
  await openFolders(endurance, root)
  await expect(branchButton(page)).toHaveText('main')

  await page.keyboard.press('ControlOrMeta+Shift+B')
  await expect(picker(page)).toContainText('Startet bei „main“')
  await listLoaded(page)
  // The field is next in the tab order.
  await page.keyboard.press('Tab')
  await expect(newName(page)).toBeFocused()

  await page.keyboard.type('-x')
  await page.keyboard.press('Enter')
  await expect(failure(page)).toContainText('nicht mit „-“ beginnen')
  await newName(page).fill('main')
  await page.keyboard.press('Enter')
  await expect(failure(page)).toContainText('Den Zweig „main“ gibt es schon')
  await newName(page).fill('has space')
  await page.keyboard.press('Enter')
  await expect(failure(page)).toContainText('kein gültiger Zweigname')
  expect(head(root)).toBe('main')
  expect(git(root, 'branch', '--format=%(refname:short)')).toBe('main')

  await newName(page).fill('feature/IDE-36')
  await page.keyboard.press('Enter')

  await expect(picker(page)).toHaveCount(0)
  await expect(branchButton(page)).toHaveText('feature/IDE-36')
  expect(head(root)).toBe('feature/IDE-36')
  expect(git(root, 'rev-parse', 'HEAD')).toBe(commit)
  // The change in the working tree came along.
  expect(git(root, 'status', '--porcelain')).toBe(' M b.txt')
  expect(errors).toEqual([])
})

test('warns about unsaved text and uncommitted changes, and cancels by default', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  branchWith(root, 'other', { 'a.txt': 'a: other\n', 'c.txt': 'c: other\n' })
  write(root, 'b.txt', 'b: edited, not committed\n')
  await openFolders(endurance, root)
  await openFile(page, 'c.txt')
  await expect(code(page, 'c.txt').locator('.cm-line').first()).toHaveText('c: main')
  await typeInto(page, 'a.txt', 'mine ')

  await branchButton(page).click()
  await listLoaded(page)
  await filter(page).fill('other')
  await page.keyboard.press('Enter')

  // The two kinds of risk are told apart.
  await expect(picker(page).getByRole('group', { name: 'Zu „other“ wechseln?' })).toBeVisible()
  await expect(picker(page).getByTestId('branch-warning-unsaved')).toContainText(
    'Ungespeicherter Text im Editor: a.txt',
  )
  await expect(picker(page).getByTestId('branch-warning-uncommitted')).toContainText(
    'Nicht committete Änderungen: 1 Änderung',
  )
  const abort = picker(page).getByRole('button', { name: 'Abbrechen' })
  await expect(abort).toBeFocused()

  // Return on the focused button, and Escape, both mean "Abbrechen".
  await page.keyboard.press('Enter')
  await expect(picker(page).getByRole('group')).toHaveCount(0)
  await expect(filter(page)).toBeFocused()
  expect(head(root)).toBe('main')
  await page.keyboard.press('Enter')
  await expect(abort).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(picker(page)).toBeVisible()
  await expect(picker(page).getByRole('group')).toHaveCount(0)
  expect(head(root)).toBe('main')
  await expect(unsavedTab(page, 'a.txt')).toBeVisible()

  await page.keyboard.press('Enter')
  await picker(page).getByRole('button', { name: 'Trotzdem wechseln' }).click()

  await expect(picker(page)).toHaveCount(0)
  await expect(branchButton(page)).toHaveText('other')
  expect(head(root)).toBe('other')
  expect(git(root, 'status', '--porcelain')).toBe(' M b.txt')
  // The tab without changes shows the file of the branch. The unsaved text survived, and the
  // editor asks which version counts instead of replacing it.
  await openFile(page, 'c.txt')
  await expect(code(page, 'c.txt').locator('.cm-line').first()).toHaveText('c: other')
  await openFile(page, 'a.txt')
  await expect(diskNotice(page)).toContainText('wurde außerhalb von Endurance geändert')
  await expect(code(page, 'a.txt').locator('.cm-line').first()).toHaveText('mine a: main')
  // The tab says both: the text is not saved, and there is a notice to answer (IDE-176).
  await expect(
    page.getByRole('tab', { name: 'a.txt (nicht gespeichert) (Hinweis)', exact: true }),
  ).toBeVisible()
  expect(errors).toEqual([])
})

test('shows what git says when it refuses, and changes nothing', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  branchWith(root, 'other', { 'a.txt': 'a: other\n' })
  write(root, 'a.txt', 'a: edited, not committed\n')
  await openFolders(endurance, root)
  await expect(branchButton(page)).toHaveText('main')

  await page.keyboard.press('ControlOrMeta+Shift+B')
  await listLoaded(page)
  await filter(page).fill('other')
  await page.keyboard.press('Enter')
  await expect(picker(page).getByTestId('branch-warning-uncommitted')).toContainText('1 Änderung')
  await expect(picker(page).getByTestId('branch-warning-unsaved')).toHaveCount(0)
  await picker(page).getByRole('button', { name: 'Trotzdem wechseln' }).click()

  // What did not happen and what to do first (IDE-193), then git's own words, in the
  // language of the user's git; they name the file.
  await expect(failure(page)).toContainText('Zu „other“ wurde nicht gewechselt.')
  await expect(failure(page)).toContainText('committe oder verwirf sie')
  await expect(failure(page)).toContainText('git meldet:')
  await expect(failure(page)).toContainText('a.txt')
  await expect(picker(page)).toBeVisible()
  expect(head(root)).toBe('main')
  expect(git(root, 'status', '--porcelain')).toBe(' M a.txt')
  expect(git(root, 'stash', 'list')).toBe('')
  await expect(branchButton(page)).toHaveText('main')
  expect(errors).toEqual([])
})

test('stays shut while another dialog lies over the window', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', base)
  await openFolders(endurance, root)
  await expect(branchButton(page)).toHaveText('main')

  await page.keyboard.press('ControlOrMeta+p')
  await expect(page.getByRole('dialog', { name: 'Datei suchen' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Shift+B')
  await expect(picker(page)).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+Shift+B')
  await expect(picker(page)).toBeVisible()
  expect(errors).toEqual([])
})
