import { mkdirSync, symlinkSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import {
  changeRows,
  changes,
  checkbox,
  createRepository,
  expect,
  expectChanges,
  folderRow,
  folderRows,
  nativePath,
  openFolders,
  test,
  write,
} from './git-fixtures'

// "Alle aufklappen" and "Alle zuklappen" in the file tree and the list of changes (IDE-87).

const files = (page: Page): Locator => page.getByTestId('area-files')
const expandAll = (area: Locator): Locator => area.getByRole('button', { name: 'Alle aufklappen' })
const collapseAll = (area: Locator): Locator => area.getByRole('button', { name: 'Alle zuklappen' })
/** A row of the file tree, by its path below the project. */
const entry = (page: Page, path: string): Locator =>
  files(page).locator(`li[data-path$="${sep}${nativePath(path)}"]`)
const openFoldersOf = (page: Page): Promise<string[]> =>
  files(page)
    .locator('li[aria-expanded="true"]')
    .evaluateAll((items) =>
      items.map((item) =>
        (item.getAttribute('data-path') ?? '').replace(/^.*[\\/]project[\\/]/, '').replaceAll('\\', '/'),
      ),
    )

/**
 * The names of the open folders of the project in front, read from the files store: the tree
 * draws only the rows in sight (IDE-177), so the page cannot count them all.
 */
const openFolderNames = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    interface Stores {
      _s: Map<string, { activeId?: string; stateOf?: (id: string) => unknown }>
    }
    const root = document.querySelector('#app') as Element & {
      __vue_app__: { config: { globalProperties: { $pinia: Stores } } }
    }
    const stores = root.__vue_app__.config.globalProperties.$pinia._s
    const id = stores.get('projects')?.activeId ?? ''
    const state = stores.get('files')?.stateOf?.(id) as {
      rows: { name: string; expanded: boolean }[]
    }
    return state.rows.filter((row) => row.expanded).map((row) => row.name)
  })

const project = (endurance: Parameters<typeof createRepository>[0]): string =>
  endurance.createFolder('project')

test('opens all folders of a repository except what git ignores, and closes them again', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'project', {
    '.gitignore': 'dist/\nnode_modules/\n',
    'src/a/deep/x.ts': 'x\n',
    'src/b/y.ts': 'y\n',
    'docs/guide.md': 'g\n',
    '.github/workflows/ci.yml': 'ci\n',
  })
  write(root, 'dist/out/z.js', 'z\n')
  write(root, 'node_modules/pkg/index.js', 'i\n')
  await openFolders(endurance, root)
  await expect(entry(page, 'src')).toBeVisible()
  await expect(entry(page, 'dist')).toHaveAttribute('data-ignored', '')

  // Nothing is open yet, so there is nothing to close.
  await expect(expandAll(files(page))).toBeEnabled()
  await expect(collapseAll(files(page))).toBeDisabled()

  // An ignored folder that is open already stays as it is, and its folders stay closed.
  await entry(page, 'dist').click()
  await expect(entry(page, 'dist/out')).toBeVisible()

  await expandAll(files(page)).click()

  // Hidden folders are opened, ignored ones are not; the buttons are named and have a tooltip.
  await expect.poll(() => openFoldersOf(page)).toEqual([
    '.github',
    '.github/workflows',
    'dist',
    'docs',
    'src',
    'src/a',
    'src/a/deep',
    'src/b',
  ])
  await expect(entry(page, 'dist/out')).toHaveAttribute('aria-expanded', 'false')
  await expect(entry(page, 'node_modules')).toHaveAttribute('aria-expanded', 'false')
  await expect(entry(page, 'src/a/deep/x.ts')).toBeVisible()
  await expect(expandAll(files(page))).toHaveAttribute('title', 'Alle aufklappen')
  await expect(collapseAll(files(page))).toHaveAttribute('title', 'Alle zuklappen')
  // All that is left to open is ignored: nothing to do.
  await expect(expandAll(files(page))).toBeDisabled()
  await expect(collapseAll(files(page))).toBeEnabled()

  // The focus in a folder that closes goes to its topmost folder in sight.
  await entry(page, 'src/a/deep').focus()
  await collapseAll(files(page)).click()
  await expect.poll(() => openFoldersOf(page)).toEqual([])
  await expect(entry(page, 'src')).toBeFocused()
  await expect(entry(page, 'src/a')).toHaveCount(0)
  await expect(collapseAll(files(page))).toBeDisabled()
  await expect(expandAll(files(page))).toBeEnabled()

  // What was open inside a closed folder is closed too.
  await entry(page, 'src').click()
  await expect(entry(page, 'src/a')).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})

test('leaves node_modules and hidden folders closed without a repository, and links alone', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = project(endurance)
  write(root, 'src/lib/a.ts', 'a\n')
  write(root, 'node_modules/pkg/index.js', 'i\n')
  write(root, '.cache/data/x', 'x\n')
  const outside = endurance.createFolder('outside')
  write(outside, 'secret.txt', 's\n')
  symlinkSync(outside, join(root, 'out-link'))
  symlinkSync(join(root, 'src'), join(root, 'in-link'))
  await openFolders(endurance, root)
  await expect(entry(page, 'src')).toBeVisible()

  await expandAll(files(page)).click()

  await expect.poll(() => openFoldersOf(page)).toEqual(['src', 'src/lib'])
  await expect(entry(page, 'node_modules')).toHaveAttribute('aria-expanded', 'false')
  await expect(entry(page, '.cache')).toHaveAttribute('aria-expanded', 'false')
  // A link to the outside is not a folder to the tree; one into the project stays closed.
  await expect(entry(page, 'out-link')).not.toHaveAttribute('aria-expanded', /.*/)
  await expect(entry(page, 'in-link')).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})

test('stops at the limit of open folders and says so', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = project(endurance)
  for (let index = 0; index < 520; index++) {
    mkdirSync(join(root, `d${String(index).padStart(3, '0')}`))
  }
  await openFolders(endurance, root)
  await expect(entry(page, 'd000')).toBeVisible()

  await expandAll(files(page)).click()

  const notice = page.getByTestId('expand-notice')
  await expect(notice).toHaveText(/500 offenen Ordnern/)
  await expect.poll(async () => (await openFolderNames(page)).length).toBe(500)
  expect(await openFolderNames(page)).toContain('d499')
  expect(await openFolderNames(page)).not.toContain('d500')
  // At the limit, there is nothing more to do.
  await expect(expandAll(files(page))).toBeDisabled()

  await collapseAll(files(page)).click()
  await expect.poll(() => openFolderNames(page)).toEqual([])
  await expect(notice).toHaveCount(0)
  await expect(expandAll(files(page))).toBeEnabled()
  expect(errors).toEqual([])
})

const edited = {
  'README.md': 'readme\n',
  'docs/guide.md': 'guide\n',
  'src/api/client.ts': 'client\n',
  'src/ui/view.ts': 'view\n',
}

function editedRepository(endurance: Parameters<typeof createRepository>[0], name: string): string {
  const root = createRepository(endurance, name, edited)
  // Longer than the committed files, so that git sees every one as changed.
  for (const path of Object.keys(edited)) write(root, path, 'edited and longer\n')
  return root
}

test('opens and closes all folders of the list of changes, without touching the checks', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = editedRepository(endurance, 'weather')
  const other = editedRepository(endurance, 'cash')
  await openFolders(endurance, root, other)
  const area = changes(page)
  await expectChanges(page, [
    'M README.md',
    'M guide.md docs',
    'M client.ts src/api',
    'M view.ts src/ui',
  ])

  // Every folder is open at first.
  await expect(expandAll(area)).toBeDisabled()
  await expect(collapseAll(area)).toBeEnabled()
  await expect(collapseAll(area)).toHaveAttribute('title', 'Alle zuklappen')

  await checkbox(page, 'src/api/client.ts').uncheck()
  await collapseAll(area).click()

  await expect(folderRows(page)).toHaveCount(2)
  for (const dir of ['docs', 'src']) {
    await expect(folderRow(page, dir)).toHaveAttribute('aria-expanded', 'false')
  }
  await expect(changeRows(page)).toHaveCount(1)
  await expect(collapseAll(area)).toBeDisabled()
  await expect(expandAll(area)).toBeEnabled()

  await expandAll(area).click()

  // The folder in the middle of the chain is open too, and the unchecked file still is.
  await expectChanges(page, [
    'M README.md',
    'M guide.md docs',
    '-M client.ts src/api',
    'M view.ts src/ui',
  ])
  for (const dir of ['docs', 'src', 'src/api', 'src/ui']) {
    await expect(folderRow(page, dir)).toHaveAttribute('aria-expanded', 'true')
  }
  await expect(expandAll(area)).toBeDisabled()

  // The open state belongs to the project.
  await collapseAll(area).click()
  await expect(changeRows(page)).toHaveCount(1)
  await page.getByRole('tab', { name: 'cash', exact: true }).click()
  await expect(changeRows(page)).toHaveCount(4)
  await expect(expandAll(area)).toBeDisabled()
  expect(errors).toEqual([])
})

test('has both buttons disabled in the list of changes when there is no folder', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'flat', { 'a.txt': 'a\n' })
  write(root, 'a.txt', 'edited and longer\n')
  await openFolders(endurance, root)

  await expectChanges(page, ['M a.txt'])
  await expect(expandAll(changes(page))).toBeDisabled()
  await expect(collapseAll(changes(page))).toBeDisabled()
  expect(errors).toEqual([])
})
