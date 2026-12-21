// What the specs of the git domain share: real repositories, with nothing of the user's Git
// configuration in the app or in the test, and a stand-in for the Trash.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { expect, test as base, type Endurance } from './harness'

/** No test may depend on how git is set up on this Mac. */
const isolation = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  XDG_CONFIG_HOME: '',
}
const identity = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
}

export const test = base.extend({
  ownHome: true,
  launchVariables: { ...isolation, ...identity },
})

/** Runs git as the user would in a terminal. */
export function git(folder: string, ...args: string[]): string {
  return execFileSync('git', ['-C', folder, ...args], {
    env: { PATH: process.env.PATH, HOME: folder, LC_ALL: 'C', ...isolation, ...identity },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).replace(/\n$/, '')
}

export function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

/** A project folder with a repository that has one commit of these files. */
export function createRepository(
  endurance: Endurance,
  name: string,
  files: Record<string, string>,
): string {
  const root = endurance.createFolder(name)
  git(root, 'init', '--quiet', '--initial-branch=main')
  for (const [path, content] of Object.entries(files)) write(root, path, content)
  git(root, 'add', '--all')
  git(root, 'commit', '--quiet', '--allow-empty', '--message=init')
  return root
}

/** Opens folders that exist already, as tabs. The first comes to the front. */
export async function openFolders(endurance: Endurance, ...folders: string[]): Promise<void> {
  const { page, chooseInDialog } = endurance
  await chooseInDialog(folders)
  await page
    .getByRole('button', { name: 'Ordner öffnen …' })
    .or(page.getByRole('button', { name: 'Weiteres Projekt öffnen' }))
    .click()
  for (const folder of folders) {
    const name = basename(folder)
    await expect(page.getByRole('tab', { name, exact: true })).toBeVisible()
  }
}

declare global {
  // In the main process of the app under test.
  var gitTrash: string[]
}

/**
 * Replaces the Trash: no test puts anything into the real one of this Mac. What is trashed
 * moves into a folder of the test, numbered from 1.
 */
export async function stubTrash({ app, tempDir }: Endurance): Promise<string> {
  const bin = join(tempDir, 'trash')
  mkdirSync(bin)
  await app.evaluate(({ shell }, folder) => {
    const fs = process.getBuiltinModule('node:fs')
    globalThis.gitTrash = []
    shell.trashItem = async (path) => {
      globalThis.gitTrash.push(path)
      fs.renameSync(path, `${folder}/${globalThis.gitTrash.length}`)
    }
  }, bin)
  return bin
}

export const trashed = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => globalThis.gitTrash)

export const changes = (page: Page): Locator => page.getByTestId('area-changes')
export const changeList = (page: Page): Locator =>
  changes(page).getByRole('tree', { name: 'Geänderte Dateien' })
/** The rows of changed files; the folder rows are `folderRows`. */
export const changeRows = (page: Page): Locator => changeList(page).locator('li[data-path]')
export const folderRows = (page: Page): Locator => changeList(page).locator('li[data-dir]')
/** A folder row, by the folder's path below the project (a joined chain: the whole chain). */
export const folderRow = (page: Page, dir: string): Locator =>
  changeList(page).locator(`li[data-dir="${dir}"]`)
export const folderCheckbox = (page: Page, dir: string): Locator =>
  folderRow(page, dir).locator('input[type=checkbox]')
/** A path below the project as the app spells it in `data-path`: with the separator of the system. */
export const nativePath = (path: string): string => path.split('/').join(sep)
/**
 * The CSS selector of a row, by the path below the project. The backslash of Windows is doubled:
 * in CSS it starts an escape, and `\a` is a line break.
 */
export const rowSelector = (path: string): string =>
  `li[data-path$="${`${sep}${nativePath(path)}`.replaceAll('\\', '\\\\')}"]`
/** The checkbox of a row, by the file's path below the project. */
export const checkbox = (page: Page, path: string): Locator =>
  changeList(page).locator(`${rowSelector(path)} input[type=checkbox]`)
export const changeRow = (page: Page, path: string): Locator =>
  changeList(page).locator(rowSelector(path))
export const allCheckbox = (page: Page): Locator =>
  changes(page).getByRole('checkbox', { name: 'Alle Änderungen auswählen' })

/**
 * The file rows in view, each as "letter name folder", with "-" in front if unchecked. The
 * folder is the one of the row above that is a level up (empty in the project's own folder).
 */
export const shownRows = (page: Page): Promise<string[]> =>
  changeList(page)
    .locator('li')
    .evaluateAll((items) => {
      const folders: string[] = []
      const rows: string[] = []
      for (const item of items) {
        const level = Number(item.getAttribute('aria-level'))
        const dir = item.getAttribute('data-dir')
        if (dir !== null) {
          folders[level] = dir
          continue
        }
        const text = (part: string): string =>
          item.querySelector(`[data-${part}]`)?.textContent?.trim() ?? ''
        const checked = item.querySelector('input')?.checked ? '' : '-'
        rows.push(`${checked}${text('letter')} ${text('name')} ${folders[level - 1] ?? ''}`.trim())
      }
      return rows
    })

export const expectChanges = (page: Page, expected: string[]): Promise<void> =>
  expect.poll(() => shownRows(page)).toEqual(expected)

export { expect }
