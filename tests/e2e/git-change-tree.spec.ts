import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import {
  allCheckbox,
  changeList,
  changeRow,
  changeRows,
  changes,
  checkbox,
  createRepository,
  expect,
  expectChanges,
  folderCheckbox,
  folderRow,
  folderRows,
  git,
  openFolders,
  test,
  write,
} from './git-fixtures'

// The list of changes as a tree of folders (IDE-74).

const sample = {
  'README.md': 'readme\n',
  'docs/guide.md': 'guide\n',
  'docs/intro.md': 'intro\n',
  'src/api/client.ts': 'client\n',
  'src/api/server.ts': 'server\n',
  'src/ui/view.ts': 'view\n',
}

/** A repository with one change in each of the sample's files. */
function editedRepository(
  endurance: Parameters<typeof createRepository>[0],
  name = 'weather',
): string {
  const root = createRepository(endurance, name, sample)
  // Longer than every sample file: git compares size and time first, and a same-size edit made
  // in the second of the commit may look unchanged to it.
  for (const path of Object.keys(sample)) write(root, path, 'edited and longer\n')
  return root
}

const allRows = [
  'M README.md',
  'M guide.md docs',
  'M intro.md docs',
  'M client.ts src/api',
  'M server.ts src/api',
  'M view.ts src/ui',
]

const projectTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })
const folderName = (page: Page, dir: string): Locator =>
  folderRow(page, dir).locator('[data-name]')
const indeterminate = (box: Locator): Promise<boolean> =>
  box.evaluate((input: HTMLInputElement) => input.indeterminate)

test('shows the changes as a tree: files of the root on top, then the folders', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)

  await openFolders(endurance, root)

  await expectChanges(page, allRows)
  await expect(changeList(page).getByRole('treeitem')).toHaveCount(10)
  await expect
    .poll(() => folderRows(page).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-dir'))))
    .toEqual(['docs', 'src', 'src/api', 'src/ui'])
  // A folder says its own part, below its parent.
  await expect(folderName(page, 'src')).toHaveText('src')
  await expect(folderName(page, 'src/api')).toHaveText('api')

  // The folder path next to the name is gone: the tree says it.
  await expect(changeList(page).locator('[data-folder]')).toHaveCount(0)

  // Tree semantics, as in the file tree.
  await expect(changeList(page)).toHaveAttribute('role', 'tree')
  await expect(changeRow(page, 'README.md')).toHaveAttribute('aria-level', '1')
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-level', '1')
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-expanded', 'true')
  await expect(changeRow(page, 'guide.md')).toHaveAttribute('aria-level', '2')
  await expect(folderRow(page, 'src/api')).toHaveAttribute('aria-level', '2')
  await expect(changeRow(page, 'client.ts')).toHaveAttribute('aria-level', '3')
  await expect(changeRow(page, 'README.md')).not.toHaveAttribute('aria-expanded', /.*/)
  // The header counts files, not folders.
  await expect(changes(page).getByTestId('git-file-count')).toHaveText('6 von 6 Änderungen')
  expect(errors).toEqual([])
})

test('joins a chain of folders that each hold only one folder into one row', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', {
    'a/b/c/one.txt': '1\n',
    'a/b/c/two.txt': '2\n',
    'top.txt': 't\n',
  })
  write(root, 'a/b/c/one.txt', 'edited\n')
  write(root, 'a/b/c/two.txt', 'edited\n')
  write(root, 'top.txt', 'edited\n')

  await openFolders(endurance, root)

  await expectChanges(page, ['M top.txt', 'M one.txt a/b/c', 'M two.txt a/b/c'])
  await expect(folderRows(page)).toHaveCount(1)
  await expect(folderName(page, 'a/b/c')).toHaveText('a/b/c')
  await expect(folderRow(page, 'a/b/c')).toHaveAttribute('aria-level', '1')
  await expect(changeRow(page, 'one.txt')).toHaveAttribute('aria-level', '2')
  expect(errors).toEqual([])
})

test('closes and opens a folder by click and with the arrow keys, kept per project', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  const other = editedRepository(endurance, 'cash')
  await openFolders(endurance, root, other)
  await expectChanges(page, allRows)

  // A click on the folder's name closes it, and its files go out of the list.
  await folderName(page, 'docs').click()
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-expanded', 'false')
  await expect(changeRows(page)).toHaveCount(4)
  await expect(changeRow(page, 'guide.md')).toHaveCount(0)
  await expect(folderRow(page, 'docs')).toBeFocused()
  await folderName(page, 'docs').click()
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-expanded', 'true')
  await expectChanges(page, allRows)

  // Closing a folder closes what is in it from sight, also an inner one that stays open.
  await folderName(page, 'src').click()
  await expect(changeRows(page)).toHaveCount(3)
  await expect(folderRows(page)).toHaveCount(2)
  await folderName(page, 'src').click()
  await expectChanges(page, allRows)

  // ←: closes an open folder; on a closed one, or on a file, goes up to the folder.
  await folderRow(page, 'src/api').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(folderRow(page, 'src/api')).toHaveAttribute('aria-expanded', 'false')
  await expect(changeRow(page, 'client.ts')).toHaveCount(0)
  await page.keyboard.press('ArrowLeft')
  await expect(folderRow(page, 'src')).toBeFocused()
  // →: opens a closed folder; on an open one goes to its first row.
  await folderRow(page, 'src/api').focus()
  await page.keyboard.press('ArrowRight')
  await expect(folderRow(page, 'src/api')).toHaveAttribute('aria-expanded', 'true')
  await expect(folderRow(page, 'src/api')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(changeRow(page, 'src/api/client.ts')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(folderRow(page, 'src/api')).toBeFocused()
  // On a file, → does nothing.
  await changeRow(page, 'src/api/client.ts').focus()
  await page.keyboard.press('ArrowRight')
  await expect(changeRow(page, 'src/api/client.ts')).toBeFocused()
  // Enter on a folder opens and closes it, too.
  await folderRow(page, 'docs').focus()
  await page.keyboard.press('Enter')
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-expanded', 'false')
  // One stop in the tab order, folders included.
  await expect(changeList(page).locator('li[tabindex="0"]')).toHaveCount(1)

  // The choice stays for this project while the app runs, and is not the other's.
  await projectTab(page, 'cash').click()
  await expectChanges(page, allRows)
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-expanded', 'true')
  await projectTab(page, 'weather').click()
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-expanded', 'false')
  await expect(changeRow(page, 'guide.md')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the checkbox of a folder checks only the files below it, with a partial state', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  await openFolders(endurance, root)
  await expectChanges(page, allRows)
  await expect(folderCheckbox(page, 'docs')).toBeChecked()
  await expect(folderCheckbox(page, 'src')).toBeChecked()

  // Unchecking a folder unchecks the files below it, and nothing else.
  await folderCheckbox(page, 'docs').click()
  await expectChanges(page, [
    'M README.md',
    '-M guide.md docs',
    '-M intro.md docs',
    'M client.ts src/api',
    'M server.ts src/api',
    'M view.ts src/ui',
  ])
  await expect(folderCheckbox(page, 'docs')).not.toBeChecked()
  expect(await indeterminate(folderCheckbox(page, 'docs'))).toBe(false)
  await expect(folderCheckbox(page, 'src')).toBeChecked()
  await expect.poll(() => indeterminate(allCheckbox(page))).toBe(true)

  // One file of a folder: the folders above it are partly checked, those beside it are not.
  await checkbox(page, 'src/api/client.ts').click()
  await expect(folderCheckbox(page, 'src/api')).not.toBeChecked()
  await expect.poll(() => indeterminate(folderCheckbox(page, 'src/api'))).toBe(true)
  await expect.poll(() => indeterminate(folderCheckbox(page, 'src'))).toBe(true)
  await expect(folderCheckbox(page, 'src/ui')).toBeChecked()
  expect(await indeterminate(folderCheckbox(page, 'src/ui'))).toBe(false)

  // A click on a partly checked folder checks everything below it.
  await folderCheckbox(page, 'src').click()
  await expect(folderCheckbox(page, 'src')).toBeChecked()
  await expect(checkbox(page, 'src/api/client.ts')).toBeChecked()
  expect(await indeterminate(folderCheckbox(page, 'src'))).toBe(false)
  await expect(checkbox(page, 'docs/guide.md')).not.toBeChecked()

  // Space on the folder, as on a file; "select all" in the header reaches everything.
  await folderRow(page, 'src/api').focus()
  await page.keyboard.press('Space')
  await expect(checkbox(page, 'src/api/server.ts')).not.toBeChecked()
  await expect(checkbox(page, 'src/ui/view.ts')).toBeChecked()
  await allCheckbox(page).click()
  await expect(changeList(page).locator('input:not(:checked)')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('commits what the folders check', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  await openFolders(endurance, root)
  // Counted, not listed: on a small screen the last row is below the edge of the list.
  await expect(changes(page).getByTestId('git-file-count')).toHaveText('6 von 6 Änderungen')

  await folderCheckbox(page, 'src').click()
  await page.getByRole('textbox', { name: 'Commit-Nachricht' }).fill('Update the docs')
  await changes(page).getByRole('button', { name: /^Commit \(/ }).click()

  await expect(changes(page).getByTestId('commit-notice')).toContainText('erstellt')
  expect(git(root, 'diff-tree', '-r', '--no-commit-id', '--name-only', 'HEAD')).toBe(
    'README.md\ndocs/guide.md\ndocs/intro.md',
  )
  // The folders that are committed are gone from the list; the unchecked one stays.
  await expectChanges(page, ['-M client.ts src/api', '-M server.ts src/api', '-M view.ts src/ui'])
  await expect(folderRow(page, 'docs')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Enter on a file shows its comparison, a click on its name too', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance)
  await openFolders(endurance, root)
  await expectChanges(page, allRows)
  const tab = (name: string): Locator =>
    page
      .getByRole('tablist', { name: 'Offene Dateien' })
      .getByRole('tab', { name: `${name} Vergleich`, exact: true })

  await changeRow(page, 'docs/guide.md').focus()
  await page.keyboard.press('Enter')
  await expect(tab('guide.md')).toHaveAttribute('aria-selected', 'true')
  // The file's row stays as it is: Enter did not check or close anything.
  await expect(checkbox(page, 'docs/guide.md')).toBeChecked()
  await expect(folderRow(page, 'docs')).toHaveAttribute('aria-expanded', 'true')

  await changeRow(page, 'src/ui/view.ts').getByText('view.ts', { exact: true }).click()
  await expect(tab('view.ts')).toHaveAttribute('aria-selected', 'true')
  expect(errors).toEqual([])
})

test('a renamed file is under its new folder, and the tooltip says from where', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  mkdirSync(join(root, 'manual'))
  git(root, 'mv', 'docs/guide.md', 'manual/guide.md')
  write(root, 'README.md', 'edited and longer\n')

  await openFolders(endurance, root)

  await expectChanges(page, ['M README.md', 'R guide.md manual'])
  await expect(changeRow(page, 'manual/guide.md')).toHaveAttribute(
    'title',
    'docs/guide.md → manual/guide.md (umbenannt)',
  )
  // The old path is not only in the tooltip: the name of the row has it, and the letter is explained.
  await expect(changeRow(page, 'manual/guide.md')).toHaveAccessibleName(
    'guide.md, manual, umbenannt, vorher docs/guide.md',
  )
  await expect(changeRow(page, 'manual/guide.md').locator('[data-letter]')).toHaveAttribute(
    'title',
    'umbenannt',
  )
  await expect(folderRows(page)).toHaveCount(1)
  expect(errors).toEqual([])
})
