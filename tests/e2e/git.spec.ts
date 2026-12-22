import type { Page } from '@playwright/test'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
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
  folderRow,
  git,
  openFolders,
  stubTrash,
  test,
  trashed,
  write,
} from './git-fixtures'
import { answerQuestions, questions } from './harness'

/** The two buttons of the question before discarding. */
const agree = 0
const refuse = 1

const sample = {
  'app/composables/useForecast.ts': 'export const hours = 1\n',
  'app/components/ForecastChart.vue': '<template />\n',
  'README.md': 'weather\n',
}

function edit(root: string): void {
  write(root, 'app/composables/useForecast.ts', 'export const hours = 2\n')
  rmSync(join(root, 'app/components/ForecastChart.vue'))
  write(root, 'tests/unit/useForecast.spec.ts', 'test\n')
}

const edited = [
  'D ForecastChart.vue app/components',
  'M useForecast.ts app/composables',
  'N useForecast.spec.ts tests/unit',
]

const branch = (page: Page) => page.getByTestId('git-branch')
const count = (page: Page) => page.getByTestId('git-change-count')
const projectTab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })

test('lists changed, new and deleted files, and shows branch and count below', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  edit(root)

  await openFolders(endurance, root)

  await expectChanges(page, edited)
  await expect(changes(page).getByTestId('git-file-count')).toHaveText('3 von 3 Änderungen')
  await expect(branch(page)).toHaveText('main')
  await expect(count(page)).toHaveText('3 Änderungen')
  for (const path of ['useForecast.ts', 'ForecastChart.vue', 'useForecast.spec.ts']) {
    await expect(checkbox(page, path)).toBeChecked()
  }
  await expect(changeRow(page, 'ForecastChart.vue')).toHaveAccessibleName(
    'ForecastChart.vue, app/components, gelöscht',
  )
  // As in the design: branch, changes, then what Claude does.
  const places = await page
    .getByTestId('area-status-bar')
    .evaluate((bar) =>
      ['git-branch', 'git-change-count', 'claude-summary'].map((id) =>
        [...bar.querySelectorAll('[data-testid]')].findIndex(
          (element) => element.getAttribute('data-testid') === id,
        ),
      ),
    )
  expect(places).toEqual([...places].sort((a, b) => a - b))
  expect(places.every((place) => place >= 0)).toBe(true)
  expect(errors).toEqual([])
})

test('follows the editor, the terminal and branch switches', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  await openFolders(endurance, root)
  await expect(changes(page)).toContainText('Keine Änderungen')
  await expect(count(page)).toHaveText('Keine Änderungen')

  // An edit in the app's own editor, saved.
  await page.getByRole('treeitem', { name: 'README.md', exact: true }).click()
  await page.locator('.cm-content').filter({ visible: true }).click()
  await page.keyboard.type('sunny ')
  await page.keyboard.press('ControlOrMeta+s')
  await expectChanges(page, ['M README.md'])
  await expect(count(page)).toHaveText('1 Änderung')

  // What a terminal or Claude does.
  git(root, 'commit', '--quiet', '--all', '--message=sunny')
  await expect(changeRows(page)).toHaveCount(0)
  git(root, 'switch', '--quiet', '--create', 'feature/IDE-31-changes')
  await expect(branch(page)).toHaveText('feature/IDE-31-changes')
  git(root, 'switch', '--quiet', '--detach')
  await expect(branch(page)).toHaveText(git(root, 'rev-parse', 'HEAD').slice(0, 7))
  await expect(branch(page)).toHaveAttribute('title', /Kein Zweig/)
  write(root, 'new.txt', 'x')
  await expectChanges(page, ['N new.txt'])
  git(root, 'add', 'new.txt')
  git(root, 'commit', '--quiet', '--message=new')
  await expect(changeRows(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('checks new changes, and keeps what was unchecked', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  edit(root)
  const other = createRepository(endurance, 'cash', { 'a.txt': 'a' })
  await openFolders(endurance, root, other)
  await expectChanges(page, edited)

  await checkbox(page, 'useForecast.ts').click()
  await expect(checkbox(page, 'useForecast.ts')).not.toBeChecked()
  write(root, 'zebra.txt', 'x')
  // The files of the project's own folder stand above its folders.
  await expectChanges(page, [
    'N zebra.txt',
    'D ForecastChart.vue app/components',
    '-M useForecast.ts app/composables',
    'N useForecast.spec.ts tests/unit',
  ])

  await projectTab(page, 'cash').click()
  await expect(changes(page)).toContainText('Keine Änderungen')
  // A change while the project is behind.
  write(root, 'README.md', 'edited behind\n')
  await projectTab(page, 'weather').click()
  await expectChanges(page, [
    'M README.md',
    'N zebra.txt',
    'D ForecastChart.vue app/components',
    '-M useForecast.ts app/composables',
    'N useForecast.spec.ts tests/unit',
  ])

  await expect(allCheckbox(page)).not.toBeChecked()
  expect(await allCheckbox(page).evaluate((box: HTMLInputElement) => box.indeterminate)).toBe(true)
  await allCheckbox(page).click()
  await expect(checkbox(page, 'useForecast.ts')).toBeChecked()
  await expect(allCheckbox(page)).toBeChecked()
  await allCheckbox(page).click()
  await expect(changeList(page).locator('input:checked')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('discards one file by right click, only after the native question', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  edit(root)
  await openFolders(endurance, root)
  await expectChanges(page, edited)
  const bin = await stubTrash(endurance)
  const file = join(root, 'app/composables/useForecast.ts')

  await answerQuestions(app, refuse)
  await changeRow(page, 'useForecast.ts').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Verwerfen …', exact: true }).click()
  await expect.poll(() => questions(app)).toHaveLength(1)
  expect((await questions(app))[0]?.[0]).toBe('Änderungen an „useForecast.ts“ verwerfen?')
  expect(readFileSync(file, 'utf8')).toBe('export const hours = 2\n')
  await expectChanges(page, edited)

  await answerQuestions(app, agree)
  await changeRow(page, 'useForecast.ts').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Verwerfen …', exact: true }).click()
  await expectChanges(page, [edited[0], edited[2]] as string[])
  expect(readFileSync(file, 'utf8')).toBe('export const hours = 1\n')

  await changeRow(page, 'useForecast.spec.ts').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Verwerfen …', exact: true }).click()
  await expectChanges(page, [edited[0]] as string[])
  // The edited file is in the Trash too, before it was overwritten (IDE-193).
  expect(await trashed(app)).toEqual([file, join(root, 'tests/unit/useForecast.spec.ts')])
  expect(readFileSync(join(bin, '1'), 'utf8')).toBe('export const hours = 2\n')
  expect(readFileSync(join(bin, '2'), 'utf8')).toBe('test\n')
  expect(git(root, 'status', '--porcelain')).toBe(' D app/components/ForecastChart.vue')
  expect(errors).toEqual([])
})

test('discards the checked files with one question, to the Trash (IDE-193)', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  edit(root)
  await openFolders(endurance, root)
  await expectChanges(page, edited)
  const bin = await stubTrash(endurance)
  const file = join(root, 'app/composables/useForecast.ts')
  // The deleted file stays: it is not checked.
  await checkbox(page, 'ForecastChart.vue').uncheck()

  await answerQuestions(app, refuse)
  await changeRow(page, 'useForecast.ts').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Ausgewählte verwerfen …' }).click()
  await expect.poll(() => questions(app)).toHaveLength(1)
  expect((await questions(app))[0]?.[0]).toBe('2 Dateien verwerfen?')
  expect(readFileSync(file, 'utf8')).toBe('export const hours = 2\n')
  await expectChanges(page, ['-D ForecastChart.vue app/components', ...edited.slice(1)])

  await answerQuestions(app, agree)
  await changeRow(page, 'useForecast.ts').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Ausgewählte verwerfen …' }).click()
  await expectChanges(page, ['-D ForecastChart.vue app/components'])
  expect(readFileSync(file, 'utf8')).toBe('export const hours = 1\n')
  // Both went to the Trash: the edited content, and the new file.
  expect(await trashed(app)).toEqual([file, join(root, 'tests/unit/useForecast.spec.ts')])
  expect(readFileSync(join(bin, '1'), 'utf8')).toBe('export const hours = 2\n')
  expect(git(root, 'status', '--porcelain')).toBe(' D app/components/ForecastChart.vue')

  // One checked change is no selection: there is nothing "selected" to discard.
  await changeRow(page, 'ForecastChart.vue').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Ausgewählte verwerfen …' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the page cannot discard without the user', async ({ endurance }) => {
  const { page } = endurance
  const root = createRepository(endurance, 'weather', sample)
  edit(root)
  await openFolders(endurance, root)
  await expectChanges(page, edited)

  // The harness answers every question that nobody expects with "cancel".
  const results = await page.evaluate(async (folder) => {
    const [project] = await window.endurance.projects.list()
    const id = project?.id ?? ''
    return Promise.all([
      window.endurance.git.discard(id, `${folder}/app/composables/useForecast.ts`),
      window.endurance.git.discard(id, `${folder}/../outside`),
    ].map((each) => each.catch(() => 'rejected')))
  }, root)

  expect(results[0]).toEqual({ ok: false, reason: 'cancelled' })
  expect(git(root, 'status', '--porcelain', '--untracked-files=all').split('\n')).toHaveLength(3)
})

test('works with the keyboard, and gives a click to the comparison', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  edit(root)
  await openFolders(endurance, root)
  await expectChanges(page, edited)
  await stubTrash(endurance)
  // What the comparison shows is tested in git-diff.spec.ts; here only the call counts.
  await page.evaluate(() => {
    interface Store {
      $onAction(listener: (call: { name: string; args: unknown[] }) => void): void
    }
    const root = document.querySelector('#app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
    }
    const calls: unknown[] = ((window as unknown as { diffs: unknown[] }).diffs = [])
    root.__vue_app__.config.globalProperties.$pinia._s
      .get('git-diff')
      ?.$onAction(({ name, args }) => name === 'openDiff' && calls.push([name, ...args]))
  })
  const diffs = (): Promise<unknown[]> =>
    page.evaluate(() => (window as unknown as { diffs: unknown[] }).diffs)

  await changeRow(page, 'useForecast.ts').getByText('useForecast.ts', { exact: true }).click()
  await expect(changeRow(page, 'useForecast.ts')).toBeFocused()
  await expect(checkbox(page, 'useForecast.ts'), 'a click on the name only shows').toBeChecked()
  const projectId = await page.evaluate(async () => (await window.endurance.projects.list())[0]?.id)
  const request = {
    kind: 'working-tree',
    projectId,
    path: join(root, 'app/composables/useForecast.ts'),
    originalPath: null,
  }
  expect(await diffs()).toEqual([['openDiff', request]])

  // One stop in the tab order; the arrows move, Space checks, Enter shows.
  await expect(changeList(page).locator('li[tabindex="0"]')).toHaveCount(1)
  await page.keyboard.press('Space')
  await expect(checkbox(page, 'useForecast.ts')).not.toBeChecked()
  await page.keyboard.press('Enter')
  expect(await diffs()).toHaveLength(2)
  await expect(checkbox(page, 'useForecast.ts')).not.toBeChecked()
  // The folder "tests/unit" (one row for the chain) is the row after the file.
  await page.keyboard.press('ArrowDown')
  await expect(folderRow(page, 'tests/unit')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(changeRow(page, 'useForecast.spec.ts')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(folderRow(page, 'app')).toBeFocused()
  await page.keyboard.press('End')
  await expect(changeRow(page, 'useForecast.spec.ts')).toBeFocused()

  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Verwerfen …', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(changeRow(page, 'useForecast.spec.ts')).toBeFocused()

  await answerQuestions(app, agree)
  // A bare Backspace discards nothing: only Delete and ⌘⌫ do (IDE-198).
  await page.keyboard.press('Backspace')
  // A discard is asynchronous (the question, then the Trash): give one the time to show.
  await page.waitForTimeout(500)
  await expect(changeRow(page, 'useForecast.spec.ts')).toBeFocused()
  expect(await trashed(app)).toHaveLength(0)
  await page.keyboard.press('ControlOrMeta+Backspace')
  await expectChanges(page, [
    'D ForecastChart.vue app/components',
    '-M useForecast.ts app/composables',
  ])
  // The row that took its place has the focus now.
  await expect(changeRow(page, 'useForecast.ts')).toBeFocused()
  expect(await trashed(app)).toHaveLength(1)
  expect(errors).toEqual([])
})

test('cannot check a conflict, and offers only to mark it as resolved', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', { 'a.txt': 'base\n' })
  git(root, 'switch', '--quiet', '--create', 'other')
  write(root, 'a.txt', 'theirs\n')
  git(root, 'commit', '--quiet', '--all', '--message=theirs')
  git(root, 'switch', '--quiet', 'main')
  write(root, 'a.txt', 'ours\n')
  git(root, 'commit', '--quiet', '--all', '--message=ours')
  expect(() => git(root, 'merge', '--quiet', 'other')).toThrow()

  await openFolders(endurance, root)

  await expectChanges(page, ['-K a.txt'])
  await expect(changeRow(page, 'a.txt')).toHaveAttribute('aria-disabled', 'true')
  await checkbox(page, 'a.txt').click({ force: true })
  await expect(checkbox(page, 'a.txt')).not.toBeChecked()
  await changeRow(page, 'a.txt').focus()
  await page.keyboard.press('Space')
  await expect(checkbox(page, 'a.txt')).not.toBeChecked()
  await expect(changeRow(page, 'a.txt')).toHaveAttribute('aria-checked', 'false')
  // Not "Verwerfen": a conflict is solved in the file. The one thing to do is to mark it.
  // Playwright takes aria-disabled for "not enabled", so the click is forced.
  await changeRow(page, 'a.txt').click({ button: 'right', force: true })
  await expect(page.getByRole('menuitem')).toHaveText(['Als gelöst markieren'])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(allCheckbox(page)).toBeDisabled()
  expect(errors).toEqual([])
})

test('stays quick and in its place with very many files and long names', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  const long = `${'a-very-long-folder-name/'.repeat(4)}${'AVeryLongComponentName'.repeat(5)}.vue`
  write(root, long, 'x')
  for (let index = 0; index < 3000; index++) {
    write(root, `many/file-${String(index).padStart(4, '0')}.txt`, '')
  }

  await openFolders(endurance, root)

  await expect(changes(page).getByTestId('git-file-count')).toHaveText('3001 von 3001 Änderungen')
  await expect(count(page)).toHaveText('3001 Änderungen')
  expect(await changeRows(page).count()).toBeLessThan(80)

  const sizes = await page.evaluate(() => {
    const height = (id: string): number =>
      document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().height ?? 0
    const area = document.querySelector('[data-testid="area-changes"]') as HTMLElement
    return {
      files: height('area-files'),
      changes: height('area-changes'),
      overflow: area.scrollWidth - area.clientWidth,
    }
  })
  expect(sizes.changes / (sizes.files + sizes.changes)).toBeLessThanOrEqual(0.61)
  expect(sizes.changes).toBeGreaterThan(150)
  expect(sizes.overflow, 'long names are cut, not scrolled to').toBe(0)
  // The header stays while the list scrolls.
  const header = changes(page).getByText('Änderungen', { exact: true })
  const before = await header.boundingBox()

  await changeRow(page, 'many/file-0000.txt').focus()
  await page.keyboard.press('End')
  await expect(changeRow(page, 'many/file-2999.txt')).toBeFocused()
  await expect(checkbox(page, 'many/file-2999.txt')).toBeInViewport()
  expect(await header.boundingBox()).toEqual(before)
  expect(await changeRows(page).count()).toBeLessThan(80)

  // The row with the focus stays, also when it is scrolled out of sight.
  await changeList(page).evaluate((list) => {
    if (list.parentElement) list.parentElement.scrollTop = 0
  })
  await expect(checkbox(page, 'many/file-0001.txt')).toBeVisible()
  await expect(changeRow(page, 'many/file-2999.txt')).toBeFocused()
  expect(errors).toEqual([])
})

test('says when there is no repository, and notices one that appears', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = endurance.createFolder('plain')
  write(root, 'a.txt', 'a')

  await openFolders(endurance, root)

  await expect(changes(page)).toContainText('Kein Git-Repository.')
  await expect(branch(page)).toHaveCount(0)
  await expect(count(page)).toHaveCount(0)

  git(root, 'init', '--quiet', '--initial-branch=main')
  await expectChanges(page, ['N a.txt'])
  await expect(branch(page)).toHaveText('main')
  await expect(branch(page)).toHaveAttribute('title', /noch ohne Commit/)
  expect(existsSync(join(root, '.git/index'))).toBe(false)
  expect(errors).toEqual([])
})
