import type { Page } from '@playwright/test'
import { chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  changeRow,
  changes,
  checkbox,
  createRepository,
  expect,
  expectChanges,
  git,
  openFolders,
  test,
  write,
} from './git-fixtures'
import { answerQuestions } from './harness'

const sample = {
  'a.txt': 'a\n',
  'b.txt': 'b\n',
  'sub/c.txt': 'c\n',
}

const type = (page: Page) => page.getByRole('combobox', { name: 'Commit-Typ' })
const ticket = (page: Page) => page.getByRole('textbox', { name: 'Ticket' })
const message = (page: Page) => page.getByRole('textbox', { name: 'Commit-Nachricht' })
/** "Commit" with what is selected: "Commit (2 von 3)". Not "Commit und Push". */
const commitButton = (page: Page) => changes(page).getByRole('button', { name: /^Commit( \(|$)/ })
/** The template "[TYPE] TICKET - …" is off for a new folder (IDE-193): the tests that use it turn it on. */
const enableTemplate = (page: Page) => changes(page).getByTestId('commit-template').check()
const reason = (page: Page) => changes(page).getByTestId('commit-reason')
const failure = (page: Page) => changes(page).getByTestId('commit-failure')
const notice = (page: Page) => changes(page).getByTestId('commit-notice')
const projectTab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })

/** A repository on a branch with a ticket in its name, with three files changed. */
function editedRepository(endurance: Parameters<typeof createRepository>[0], name = 'weather') {
  const root = createRepository(endurance, name, sample)
  git(root, 'switch', '--quiet', '--create', 'feature/ide-34-commit-form')
  write(root, 'a.txt', 'a edited\n')
  write(root, 'b.txt', 'b edited\n')
  write(root, 'new.txt', 'new\n')
  return root
}

/** The message as stored, without its last line break. */
const lastMessage = (root: string): string =>
  git(root, 'log', '-1', '--format=%B').replace(/\n+$/, '')
const lastFiles = (root: string): string =>
  git(root, 'diff-tree', '-r', '--no-commit-id', '--name-only', 'HEAD')

test('commits the checked files with type, ticket from the branch and message', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])

  // Off by default: no type and no ticket, and a message is committed as it was typed.
  await expect(type(page)).toHaveCount(0)
  await expect(ticket(page)).toHaveCount(0)
  await enableTemplate(page)
  await expect(ticket(page)).toHaveValue('IDE-34')
  await expect(type(page)).toHaveValue('FEATURE')
  await expect(type(page).locator('option')).toHaveText(['[FEATURE]', '[TASK]', '[BUGFIX]'])
  // Nothing to commit without a message, and the text beside the button says why.
  await expect(commitButton(page)).toBeDisabled()
  await expect(reason(page)).toHaveText('Schreib eine Nachricht.')
  await expect(commitButton(page)).toHaveAccessibleDescription('Schreib eine Nachricht.')
  // The key that commits from the fields is named to assistive technology (IDE-176).
  await expect(message(page)).toHaveAttribute('aria-keyshortcuts', /Enter/)
  await expect(ticket(page)).toHaveAttribute('aria-keyshortcuts', /Enter/)

  await checkbox(page, 'b.txt').click()
  await message(page).fill('Add the commit form')
  await expect(commitButton(page)).toBeEnabled()
  await commitButton(page).click()

  await expectChanges(page, ['-M b.txt'])
  await expect(notice(page)).toContainText('erstellt')
  await expect(message(page)).toHaveValue('')
  expect(lastMessage(root)).toBe('[FEATURE] IDE-34 - Add the commit form')
  expect(lastFiles(root)).toBe('a.txt\nnew.txt')
  // What was not checked is still a change, and still where it was.
  expect(git(root, 'status', '--porcelain')).toBe(' M b.txt')
  // The next commit starts with the same type and ticket.
  await expect(ticket(page)).toHaveValue('IDE-34')
  expect(errors).toEqual([])
})

// IDE-190: after `git add -p` in the terminal, the commit takes what is staged, and says so.
test('commits the message as it was typed while the template is off, and remembers the switch (IDE-193)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])

  await expect(changes(page).getByTestId('commit-template')).not.toBeChecked()
  await message(page).fill('fix: plain words')
  await commitButton(page).click()
  await expect(notice(page)).toContainText('erstellt')
  expect(lastMessage(root)).toBe('fix: plain words')

  // The switch is a setting of the folder: it stays when the folder is looked at again.
  write(root, 'a.txt', 'again\n')
  await expectChanges(page, ['M a.txt'])
  await enableTemplate(page)
  await expect(ticket(page)).toHaveValue('IDE-34')
  await message(page).fill('Templated')
  await commitButton(page).click()
  await expect(notice(page)).toContainText('erstellt')
  expect(lastMessage(root)).toBe('[FEATURE] IDE-34 - Templated')
  expect(errors).toEqual([])
})

test('commits only the staged part of a file that is staged in part, and says so', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  write(root, 'a.txt', 'a\nwanted\n')
  git(root, 'add', 'a.txt')
  write(root, 'a.txt', 'a\nwanted\nnot wanted\n')
  write(root, 'b.txt', 'b edited\n')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt'])

  // The list says it, in the row and for the screen reader, and the head and the button count.
  await expect(changeRow(page, 'a.txt')).toHaveAttribute('title', /teilweise vorgemerkt/)
  await expect(changeRow(page, 'a.txt').locator('[data-partial]')).toBeVisible()
  await expect(changeRow(page, 'b.txt').locator('[data-partial]')).toHaveCount(0)
  await expect(changes(page).getByTestId('git-file-count')).toHaveText('2 von 2 Änderungen')
  await expect(commitButton(page)).toHaveText('Commit (2 von 2)')
  await expect(changes(page).getByTestId('commit-partly-staged')).toContainText(
    '„a.txt“ ist teilweise vorgemerkt',
  )

  await checkbox(page, 'b.txt').click()
  await expect(changes(page).getByTestId('git-file-count')).toHaveText('1 von 2 Änderungen')
  await expect(commitButton(page)).toHaveText('Commit (1 von 2)')
  await checkbox(page, 'b.txt').click()
  await message(page).fill('Take the staged part')
  await commitButton(page).click()

  await expect(notice(page)).toContainText('„a.txt“ war teilweise vorgemerkt')
  expect(git(root, 'show', 'HEAD:a.txt')).toBe('a\nwanted')
  expect(git(root, 'show', 'HEAD:b.txt')).toBe('b edited')
  // The line that was left out is still there, and still a change.
  expect(git(root, 'status', '--porcelain')).toBe(' M a.txt')
  expect(git(root, 'diff', '--', 'a.txt')).toContain('+not wanted')
  await expectChanges(page, ['M a.txt'])
  expect(errors).toEqual([])
})

test('leaves out the ticket and its hyphen, and keeps what was typed or cleared', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])

  await enableTemplate(page)
  await ticket(page).fill('')
  await type(page).selectOption('TASK')
  // The status is read again: the cleared ticket is not filled in anew.
  write(root, 'zebra.txt', 'z\n')
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt', 'N zebra.txt'])
  await expect(ticket(page)).toHaveValue('')

  await message(page).fill('Update dependencies')
  await commitButton(page).click()
  await expect(notice(page)).toContainText('erstellt')
  expect(lastMessage(root)).toBe('[TASK] Update dependencies')

  // A ticket that was typed stays too.
  write(root, 'a.txt', 'again\n')
  await ticket(page).fill('HO-9')
  write(root, 'b.txt', 'again\n')
  await expectChanges(page, ['M a.txt', 'M b.txt'])
  await expect(ticket(page)).toHaveValue('HO-9')
  await message(page).fill('Second')
  await message(page).press('ControlOrMeta+Enter')
  await expect(notice(page)).toContainText('erstellt')
  expect(lastMessage(root)).toBe('[TASK] HO-9 - Second')
  expect(errors).toEqual([])
})

test('sends a message of several lines and a first line with # unchanged', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  git(root, 'config', 'commit.cleanup', 'strip')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])

  await enableTemplate(page)
  const text = '#123 fix the form\n\nBody line\n# not a comment\n\n\nAfter two blank lines  \n  indented'
  await message(page).fill(text)
  await commitButton(page).click()
  await expect(notice(page)).toContainText('erstellt')
  expect(lastMessage(root)).toBe(`[FEATURE] IDE-34 - ${text.trimEnd()}`)
  expect(errors).toEqual([])
})

test('keeps the draft per project across tab switches', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  const other = createRepository(endurance, 'cash', { 'x.txt': 'x\n' })
  write(other, 'x.txt', 'edited\n')
  await openFolders(endurance, root, other)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])

  await enableTemplate(page)
  await type(page).selectOption('BUGFIX')
  await ticket(page).fill('FM-3')
  await message(page).fill('Half written\nsecond line')

  await projectTab(page, 'cash').click()
  await expectChanges(page, ['M x.txt'])
  await enableTemplate(page)
  await expect(ticket(page)).toHaveValue('')
  await expect(message(page)).toHaveValue('')
  await message(page).fill('Other draft')

  await projectTab(page, 'weather').click()
  await expect(type(page)).toHaveValue('BUGFIX')
  await expect(ticket(page)).toHaveValue('FM-3')
  await expect(message(page)).toHaveValue('Half written\nsecond line')
  await projectTab(page, 'cash').click()
  await expect(message(page)).toHaveValue('Other draft')
  expect(errors).toEqual([])
})

test('shows what a rejecting hook said, keeps the draft and leaves the index as it was', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  git(root, 'add', 'b.txt')
  const hook = join(root, '.git/hooks/pre-commit')
  write(
    root,
    '.git/hooks/pre-commit',
    '#!/bin/sh\necho "lint: a.txt has 1 problem"\necho "see the log" >&2\nexit 1\n',
  )
  chmodSync(hook, 0o755)
  const stage = git(root, 'ls-files', '--stage')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])

  await enableTemplate(page)
  await type(page).selectOption('TASK')
  await message(page).fill('Will be rejected')
  await commitButton(page).click()

  await expect(failure(page)).toContainText('Der Commit ist nicht zustande gekommen')
  await expect(failure(page).getByTestId('notice-details')).toHaveText(
    'lint: a.txt has 1 problem\nsee the log',
  )
  await expect(message(page)).toHaveValue('Will be rejected')
  await expect(type(page)).toHaveValue('TASK')
  await expect(ticket(page)).toHaveValue('IDE-34')
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])
  expect(git(root, 'ls-files', '--stage')).toBe(stage)
  expect(git(root, 'status', '--porcelain')).toBe(' M a.txt\nM  b.txt\n?? new.txt')

  // The hook is happy now: the same draft goes through.
  rmSync(hook)
  await commitButton(page).click()
  await expect(notice(page)).toContainText('erstellt')
  await expect(failure(page)).toHaveCount(0)
  expect(lastMessage(root)).toBe('[TASK] IDE-34 - Will be rejected')
  expect(errors).toEqual([])
})

test('says in German what to do during a merge', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  git(root, 'switch', '--quiet', '--create', 'side')
  write(root, 'b.txt', 'b on side\n')
  git(root, 'commit', '--quiet', '--all', '--message=side')
  git(root, 'switch', '--quiet', 'main')
  write(root, 'a.txt', 'a on main\n')
  git(root, 'commit', '--quiet', '--all', '--message=main')
  git(root, 'merge', '--quiet', '--no-ff', '--no-commit', 'side')
  write(root, 'sub/c.txt', 'c edited\n')
  await openFolders(endurance, root)
  await expect(checkbox(page, 'c.txt')).toBeChecked()

  await message(page).fill('Not during a merge')
  await commitButton(page).click()

  await expect(failure(page)).toContainText('Gerade läuft ein Merge')
  await expect(failure(page)).toContainText('Knopf im Bereich „Änderungen“')
  await expect(message(page)).toHaveValue('Not during a merge')
  expect(git(root, 'rev-list', '--count', 'HEAD')).toBe('2')
  expect(git(root, 'status', '--porcelain')).toContain(' M sub/c.txt')
  expect(errors).toEqual([])
})

// IDE-171: the button goes with what it did, but only when git is through.
test('keeps the focus in the changes when a commit or the end of a merge takes the button away', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  git(root, 'switch', '--quiet', '--create', 'side')
  write(root, 'b.txt', 'b on side\n')
  git(root, 'commit', '--quiet', '--all', '--message=side')
  git(root, 'switch', '--quiet', 'main')
  write(root, 'a.txt', 'a on main\n')
  git(root, 'commit', '--quiet', '--all', '--message=main')
  git(root, 'merge', '--quiet', '--no-ff', '--no-commit', 'side')
  write(root, 'sub/c.txt', 'c edited\n')
  await openFolders(endurance, root)

  // "Abbrechen" is the first button of the question.
  await answerQuestions(app, 0)
  const abort = changes(page).getByTestId('git-abort-activity')
  await abort.focus()
  await page.keyboard.press('Enter')
  await expect(abort).toHaveCount(0)
  await expectChanges(page, ['M c.txt sub'])
  await expect(changes(page).getByRole('treeitem').first()).toBeFocused()

  // With the last change the list is gone; the form stays for the notice, and goes with it.
  await message(page).fill('All of it')
  await commitButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(notice(page)).toContainText('erstellt')
  await expectChanges(page, [])
  await expect(commitButton(page)).toBeFocused()
  await notice(page).getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(commitButton(page)).toHaveCount(0)
  await expect(page.getByTestId('changes-pane')).toBeFocused()
  expect(errors).toEqual([])
})

test('asks for a file, and tells about a detached HEAD', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  git(root, 'stash', '--quiet', '--include-untracked')
  git(root, 'switch', '--quiet', '--detach')
  git(root, 'stash', 'pop', '--quiet')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])
  await expect(changes(page)).toContainText('Kein Zweig ausgecheckt')

  await message(page).fill('Detached')
  await changes(page).getByRole('checkbox', { name: 'Alle Änderungen auswählen' }).click()
  await expect(commitButton(page)).toBeDisabled()
  await expect(reason(page)).toHaveText('Wähle mindestens eine Datei aus.')
  // The keyboard asks anyway, and is told.
  await message(page).press('ControlOrMeta+Enter')
  await expect(failure(page)).toHaveText(/Wähle mindestens eine Datei/)

  await checkbox(page, 'a.txt').click()
  await commitButton(page).click()
  await expect(notice(page)).toContainText('erstellt')
  expect(lastFiles(root)).toBe('a.txt')
  expect(git(root, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD')
  expect(errors).toEqual([])
})

test('keeps the text inside the commit buttons at the narrowest column (IDE-156)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M b.txt', 'N new.txt'])

  // The narrowest the left column can be made, from the keyboard.
  const separator = page.getByRole('separator', { name: 'Breite der linken Spalte' })
  await separator.focus()
  await page.keyboard.press('Home')
  await expect(separator).toHaveAttribute('aria-valuenow', '180')

  const form = page.getByTestId('commit-form')
  const formBox = await form.boundingBox()
  expect(formBox?.width).toBeLessThanOrEqual(180)
  for (const testId of ['commit-button', 'commit-push-button']) {
    const button = form.getByTestId(testId)
    const fit = await button.evaluate((element, edge) => {
      const box = element.getBoundingClientRect()
      return {
        textFits: element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth,
        inside: box.left >= edge.left - 1 && box.right <= edge.right + 1,
      }
    }, formBox ? { left: formBox.x, right: formBox.x + formBox.width } : { left: 0, right: 0 })
    expect(fit, testId).toEqual({ textFits: true, inside: true })
  }
  expect(errors).toEqual([])
})
