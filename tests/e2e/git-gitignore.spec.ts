import type { Locator, Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  changeRow,
  changeRows,
  changes,
  createRepository,
  expect,
  expectChanges,
  folderRow,
  openFolders,
  test,
  write,
} from './git-fixtures'

// "Zu .gitignore hinzufügen" in the list of changes and in the file tree (IDE-85).

const sample = {
  '.gitignore': 'node_modules/\n',
  'README.md': 'readme\n',
  'src/a.ts': 'export const a = 1\n',
}

/** A repository with new files, a new folder and a change to a tracked one. */
function prepared(endurance: Parameters<typeof createRepository>[0], name = 'weather'): string {
  const root = createRepository(endurance, name, sample)
  write(root, 'README.md', 'readme, changed\n')
  write(root, 'secret.env', 'KEY=1\n')
  write(root, 'build/out.js', 'x\n')
  write(root, 'build/more/deep.js', 'x\n')
  write(root, 'node_modules/pkg/index.js', 'x\n')
  return root
}

const menu = (page: Page): Locator => page.getByRole('menu')
const ignoreItem = (page: Page): Locator =>
  menu(page).getByRole('menuitem', { name: 'Zu .gitignore hinzufügen', exact: true })
const gitignore = (root: string): string => readFileSync(join(root, '.gitignore'), 'utf8')

const treeRow = (page: Page, name: string): Locator =>
  page
    .getByTestId('area-files')
    .getByRole('treeitem', {
      name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(,| |$)`),
    })

test('adds an untracked file or folder from the list of changes', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = prepared(endurance)
  await openFolders(endurance, root)
  // The files of the project's own folder come first.
  await expectChanges(page, [
    'M README.md',
    'N secret.env',
    'N deep.js build/more',
    'N out.js build',
  ])

  // A tracked file that changed has "Verwerfen …", and nothing to ignore.
  await changeRow(page, 'README.md').click({ button: 'right' })
  // With several changes checked, "Ausgewählte verwerfen …" is there too (IDE-193).
  await expect(menu(page).getByRole('menuitem')).toHaveText([/Verwerfen/, /Ausgewählte verwerfen/])
  await page.keyboard.press('Escape')

  // A new file: the entry is there next to "Verwerfen …".
  await changeRow(page, 'secret.env').click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    /Verwerfen/,
    /Ausgewählte verwerfen/,
    /Zu \.gitignore hinzufügen/,
  ])
  await ignoreItem(page).click()

  // The file is gone from the list, the .gitignore is there, and the tree dims the file.
  await expect(changeRow(page, 'secret.env')).toHaveCount(0)
  await expect(changeRow(page, '.gitignore')).toBeVisible()
  expect(gitignore(root)).toBe('node_modules/\n/secret.env\n')
  await expect(treeRow(page, 'secret.env')).toHaveAttribute('data-ignored', '')

  // A folder whose files are all new.
  await folderRow(page, 'build').click({ button: 'right' })
  // The folder also offers to discard everything in it (IDE-193).
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    /Alles in diesem Ordner verwerfen/,
    /Zu \.gitignore hinzufügen/,
  ])
  await ignoreItem(page).click()
  await expect(changeRows(page)).toHaveCount(2)
  expect(gitignore(root)).toBe('node_modules/\n/secret.env\n/build/\n')
  // Nothing went wrong, so there is no notice anywhere.
  await expect(page.locator('[data-notice]')).toHaveCount(0)

  // A folder with a tracked file in it only offers to discard: nothing in it can be added as a whole.
  write(root, 'src/b.ts', 'export const b = 1\n')
  await expect(changeRow(page, 'b.ts')).toBeVisible()
  await folderRow(page, 'src').click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem')).toHaveText([/Alles in diesem Ordner verwerfen/])
  await expect(ignoreItem(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('adds from the keyboard, and creates the .gitignore if there is none', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'bare', { 'a.txt': 'a\n' })
  write(root, 'junk.tmp', 'x\n')
  await openFolders(endurance, root)
  await expect(changeRow(page, 'junk.tmp')).toBeVisible()
  expect(existsSync(join(root, '.gitignore'))).toBe(false)

  await changeRow(page, 'junk.tmp').focus()
  await page.keyboard.press('Shift+F10')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(ignoreItem(page)).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(changeRow(page, 'junk.tmp')).toHaveCount(0)
  await expect(changeRow(page, '.gitignore')).toBeVisible()
  await expect(changeRow(page, '.gitignore')).toContainText('N')
  expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe('/junk.tmp\n')
  expect(errors).toEqual([])
})

test('offers the entry in the file tree, greyed out for tracked and ignored paths', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = prepared(endurance)
  await openFolders(endurance, root)
  await expect(treeRow(page, 'secret.env')).toBeVisible()

  // Tracked, ignored, and a folder with something tracked in it: disabled.
  for (const name of ['README.md', 'node_modules', 'src']) {
    await treeRow(page, name).click({ button: 'right' })
    await expect(ignoreItem(page)).toBeDisabled()
    await page.keyboard.press('Escape')
  }

  // Not for the project folder itself.
  const tree = page.getByTestId('area-files').getByRole('tree')
  // Measured anew for each try: the list of changes below may still grow and take room from it.
  await expect(async () => {
    const box = await tree.boundingBox()
    await tree.click({ button: 'right', position: { x: 20, y: (box?.height ?? 0) - 5 }, timeout: 2000 })
  }).toPass({ timeout: 20_000 })
  await expect(menu(page).getByRole('menuitem', { name: /gitignore/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // A new file, and a new folder.
  await treeRow(page, 'secret.env').click({ button: 'right' })
  await expect(ignoreItem(page)).toBeEnabled()
  await ignoreItem(page).click()
  await expect(treeRow(page, 'secret.env')).toHaveAttribute('data-ignored', '')
  await expect(treeRow(page, 'secret.env')).toBeFocused()

  await treeRow(page, 'build').click({ button: 'right' })
  await ignoreItem(page).click()
  await expect(treeRow(page, 'build')).toHaveAttribute('data-ignored', '')
  expect(gitignore(root)).toBe('node_modules/\n/secret.env\n/build/\n')

  // Now both are ignored: the entry is greyed out.
  await treeRow(page, 'build').click({ button: 'right' })
  await expect(ignoreItem(page)).toBeDisabled()
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

test('masks characters that mean something in a pattern', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'masks', { 'a.txt': 'a\n' })
  write(root, '#notes.txt', 'x\n')
  write(root, 'a*b.txt', 'x\n')
  await openFolders(endurance, root)

  for (const name of ['#notes.txt', 'a*b.txt']) {
    await treeRow(page, name).click({ button: 'right' })
    await ignoreItem(page).click()
    await expect(treeRow(page, name)).toHaveAttribute('data-ignored', '')
  }
  expect(gitignore(root)).toBe('/\\#notes.txt\n/a\\*b.txt\n')
  expect(errors).toEqual([])
})

test('does not write while the .gitignore has unsaved changes in the editor', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = prepared(endurance)
  await openFolders(endurance, root)

  await treeRow(page, '.gitignore').click()
  const editor = page.locator('.cm-content').filter({ visible: true })
  await editor.click()
  await page.keyboard.type('typed, not saved\n')

  await treeRow(page, 'secret.env').click({ button: 'right' })
  await ignoreItem(page).click()

  // Where the menu was opened: at the tree, not in the list of changes (IDE-195).
  await expect(page.getByTestId('area-files').getByTestId('files-error')).toContainText(
    'In der .gitignore stehen ungespeicherte Änderungen. „secret.env“ wurde nicht eingetragen.',
  )
  await expect(changes(page).getByTestId('git-changes-error')).toHaveCount(0)
  expect(gitignore(root)).toBe('node_modules/\n')
  await expect(changeRow(page, 'secret.env')).toBeVisible()

  // Saved, it goes through, and the editor shows the new line.
  await editor.click()
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => gitignore(root)).toBe('node_modules/\ntyped, not saved\n')
  await treeRow(page, 'secret.env').click({ button: 'right' })
  await ignoreItem(page).click()
  await expect(changeRow(page, 'secret.env')).toHaveCount(0)
  expect(gitignore(root)).toBe('node_modules/\ntyped, not saved\n/secret.env\n')
  expect(errors).toEqual([])
})

test('has nothing to add in a folder that is no repository', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = endurance.createFolder('plain')
  write(root, 'a.txt', 'a\n')
  await openFolders(endurance, root)

  await treeRow(page, 'a.txt').click({ button: 'right' })
  await expect(ignoreItem(page)).toBeDisabled()
  expect(existsSync(join(root, '.gitignore'))).toBe(false)
  expect(errors).toEqual([])
})
