import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import { changeRow, createRepository, expect, openFolders, test, write } from './git-fixtures'
import type { Endurance } from './harness'
import { copiedTexts, stubClipboard } from './path-support'
import { literally, shortcut, showInFileManager } from './platform'

const files = {
  'src/main/git/log.ts': 'export {}\n',
  'package.json': '{}\n',
}

test.beforeEach(async ({ endurance }) => {
  await stubClipboard(endurance.app)
})

const tree = (page: Page): Locator => page.getByRole('tree')
const row = (page: Page, name: string): Locator =>
  tree(page).getByRole('treeitem', { name, exact: true })
const menu = (page: Page): Locator => page.getByRole('menu')
const menuItem = (page: Page, name: string): Locator =>
  menu(page).getByRole('menuitem', { name, exact: true })
const fileTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab', { name, exact: true })
/** The short note where the copy was asked for, which is also what a screen reader hears. */
const copied = (page: Page): Locator => page.getByTestId('files-note')

async function openTree(endurance: Endurance): Promise<string> {
  const root = createRepository(endurance, 'weather', files)
  await openFolders(endurance, root)
  await expect(tree(endurance.page)).toBeVisible()
  return root
}

test('copies the path of a file, a folder and the project folder from the tree menu', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = await openTree(endurance)
  await row(page, 'src').click()
  await row(page, 'main').click()
  await row(page, 'git').click()

  await row(page, 'log.ts').click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    /Öffnen/,
    /Neue Datei/,
    /Neuer Ordner/,
    new RegExp(showInFileManager),
    new RegExp(`Pfad kopieren\\s*${literally(shortcut('⇧⌘C'))}`),
    /Absoluten Pfad kopieren/,
    /Umbenennen/,
    /Zu \.gitignore hinzufügen/,
    /In den Papierkorb legen/,
  ])
  await menuItem(page, 'Pfad kopieren').click()
  await expect.poll(() => copiedTexts(app)).toEqual(['src/main/git/log.ts'])
  await expect(copied(page)).toContainText('Pfad kopiert')
  await expect(page.getByTestId('live-polite')).toHaveText('Pfad kopiert')
  await expect(row(page, 'log.ts')).toBeFocused()

  await row(page, 'log.ts').click({ button: 'right' })
  await menuItem(page, 'Absoluten Pfad kopieren').click()
  await expect
    .poll(() => copiedTexts(app))
    .toEqual(['src/main/git/log.ts', join(root, 'src/main/git/log.ts')])

  await row(page, 'git').click({ button: 'right' })
  await menuItem(page, 'Pfad kopieren').click()
  await expect.poll(() => copiedTexts(app)).toHaveLength(3)
  expect((await copiedTexts(app))[2]).toBe('src/main/git')

  // Below the last row: the project folder, which has only the absolute path.
  const box = await tree(page).boundingBox()
  await tree(page).click({ button: 'right', position: { x: 20, y: (box?.height ?? 0) - 5 } })
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    /Neue Datei/,
    /Neuer Ordner/,
    new RegExp(showInFileManager),
    /Absoluten Pfad kopieren/,
  ])
  await menuItem(page, 'Absoluten Pfad kopieren').click()
  await expect.poll(() => copiedTexts(app)).toHaveLength(4)
  expect((await copiedTexts(app))[3]).toBe(root)
  expect(errors).toEqual([])
})

test('copies the path from the menu of a file tab and of a comparison', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = await openTree(endurance)
  write(root, 'src/main/git/log.ts', 'export const changed = true\n')
  await row(page, 'package.json').click()
  await expect(fileTab(page, 'package.json')).toHaveAttribute('aria-selected', 'true')

  await fileTab(page, 'package.json').click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    'Schließen',
    'Andere schließen',
    'Alle schließen',
    /Blame/,
    new RegExp(`Pfad kopieren\\s*${literally(shortcut('⇧⌘C'))}`),
    'Absoluten Pfad kopieren',
  ])
  await menuItem(page, 'Pfad kopieren').click()
  await menuItem(page, 'Absoluten Pfad kopieren').waitFor({ state: 'detached' })
  await fileTab(page, 'package.json').click({ button: 'right' })
  await menuItem(page, 'Absoluten Pfad kopieren').click()
  await expect
    .poll(() => copiedTexts(app))
    .toEqual(['package.json', join(root, 'package.json')])

  // A comparison copies the path of the file that it compares.
  await changeRow(page, 'src/main/git/log.ts').getByText('log.ts', { exact: true }).click()
  const comparison = page.getByRole('tab', { name: 'log.ts Vergleich', exact: true })
  await expect(comparison).toHaveAttribute('aria-selected', 'true')
  await comparison.click({ button: 'right' })
  await menuItem(page, 'Pfad kopieren').click()
  await expect.poll(() => copiedTexts(app)).toHaveLength(3)
  expect((await copiedTexts(app))[2]).toBe('src/main/git/log.ts')
  // The note stands above the comparison too, not only above a file (IDE-195).
  await expect(copied(page)).toContainText('Pfad kopiert')
  expect(errors).toEqual([])
})

test('copies the relative path with ⇧⌘C from the tree row or from the file in front', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  await openTree(endurance)
  await row(page, 'package.json').click()
  await expect(fileTab(page, 'package.json')).toHaveAttribute('aria-selected', 'true')

  // The focus in the tree: the row, not the file in front.
  await row(page, 'src').click()
  await expect(row(page, 'src')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Shift+C')
  await expect.poll(() => copiedTexts(app)).toEqual(['src'])
  await expect(copied(page)).toContainText('Pfad kopiert')

  // The terminal keeps the key.
  await page.getByTestId('terminal-pane').locator('.xterm-helper-textarea').first().focus()
  await page.keyboard.press('ControlOrMeta+Shift+C')

  // The focus in the editor: the file in front.
  await page.locator('.code-view .cm-content').click()
  await page.keyboard.press('ControlOrMeta+Shift+C')
  await expect.poll(() => copiedTexts(app)).toEqual(['src', 'package.json'])

  // ⌘C alone is still just copy.
  await page.keyboard.press('ControlOrMeta+c')
  expect(await copiedTexts(app)).toEqual(['src', 'package.json'])
  expect(errors).toEqual([])
})
