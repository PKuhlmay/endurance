import type { Locator, Page } from '@playwright/test'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  changeRow,
  checkbox,
  createRepository,
  expect,
  git,
  openFolders,
  test,
  write,
} from './git-fixtures'
import { clickMenu } from './harness'
import { literally } from './platform'

const forecast = 'app/composables/useForecast.ts'
const original = [
  "import { ref } from 'vue'",
  '',
  'export const hours = 24',
  '',
  'export const unit = "h"',
  '',
].join('\n')
const edited = original.replace('hours = 24', 'hours = 48')

const sample = { [forecast]: original, 'README.md': 'weather\n' }

const view = (page: Page): Locator => page.getByTestId('git-diff')
/** The committed side on the left, and the current one on the right. */
const before = (page: Page): Locator => view(page).locator('.cm-merge-a')
const after = (page: Page): Locator => view(page).locator('.cm-merge-b')
const linesOf = (side: Locator): Promise<string[]> =>
  side.locator('.cm-line').evaluateAll((lines) => lines.map((line) => line.textContent ?? ''))
const changedLines = (side: Locator): Locator => side.locator('.cm-changedLine')

const editorTabs = (page: Page): Locator =>
  page.getByRole('tablist', { name: 'Offene Dateien' }).getByRole('tab')
const diffTab = (page: Page, name: string): Locator =>
  editorTabs(page).and(page.getByRole('tab', { name: `${name} Vergleich`, exact: true }))
const fileTab = (page: Page, name: string): Locator =>
  editorTabs(page).and(page.getByRole('tab', { name, exact: true }))
const openButton = (page: Page): Locator =>
  view(page).getByRole('button', { name: 'Datei öffnen' })
/** The editor of a file, not one of the two sides of a comparison. */
const fileEditor = (page: Page): Locator => page.locator('.code-view .cm-content')

/** A click on the name of a changed file. */
const compare = (page: Page, path: string): Promise<void> =>
  changeRow(page, path)
    .getByText(path.slice(path.lastIndexOf('/') + 1), { exact: true })
    .click()

// In the file tree only, and with or without the word about its git state, which comes a moment
// after the file does.
const treeFile = (page: Page, name: string): Locator =>
  page
    .getByRole('tree', { name: /^Dateien von / })
    .getByRole('treeitem', { name: new RegExp(`^${literally(name)}( [a-zäöü]+)?$`) })

/** What the history (IDE-37) will do: ask the store for a file of a commit. */
async function openDiffOfCommit(
  page: Page,
  root: string,
  commit: string,
  path: string,
): Promise<void> {
  await page.evaluate(
    async ([id, file]) => {
      interface Store {
        openDiff(request: object): void
      }
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const [project] = await window.endurance.projects.list()
      stores.get('git-diff')?.openDiff({
        kind: 'commit',
        projectId: project?.id ?? '',
        commit: id,
        path: file,
        originalPath: null,
      })
    },
    [commit, join(root, path)] as const,
  )
}

test('shows old and new side by side with the differences highlighted, read only', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  write(root, forecast, edited)
  await openFolders(endurance, root)

  await compare(page, forecast)

  await expect(diffTab(page, 'useForecast.ts')).toHaveAttribute('aria-selected', 'true')
  await expect(checkbox(page, forecast), 'the list keeps the focus').toBeFocused()
  await expect(view(page).getByTestId('git-diff-path')).toHaveText(
    'app › composables › useForecast.ts',
  )
  await expect(view(page).getByTestId('git-diff-before')).toHaveText('Letzter Commit')
  await expect(view(page).getByTestId('git-diff-after')).toHaveText('Auf der Platte')
  await expect.poll(() => linesOf(before(page))).toEqual(original.split('\n'))
  await expect.poll(() => linesOf(after(page))).toEqual(edited.split('\n'))
  await expect(changedLines(before(page))).toHaveText(['export const hours = 24'])
  await expect(changedLines(after(page))).toHaveText(['export const hours = 48'])
  // Only the number is marked within the line.
  await expect(after(page).locator('.cm-changedText')).toHaveText('48')

  // Side by side, old on the left.
  const [left, right] = await Promise.all([before(page).boundingBox(), after(page).boundingBox()])
  expect((left?.x ?? 0) + (left?.width ?? 0)).toBeLessThanOrEqual((right?.x ?? 0) + 1)
  expect(Math.abs((left?.y ?? 0) - (right?.y ?? 1000))).toBeLessThan(2)
  // The colors of the theme, and the languages of the editor.
  const background = (side: Locator): Promise<string> =>
    changedLines(side).evaluate((line) => getComputedStyle(line).backgroundColor)
  expect(await background(before(page))).toBe('rgb(253, 232, 230)')
  expect(await background(after(page))).toBe('rgb(226, 246, 231)')
  const keyword = after(page).locator('.cm-line span', { hasText: /^export$/ })
  expect(await keyword.first().evaluate((span) => getComputedStyle(span).color)).toBe(
    'rgb(124, 58, 237)',
  )

  // Nothing can be changed here.
  for (const side of [before(page), after(page)]) {
    await expect(side.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')
    await side.getByText('export const unit = "h"').click()
    await page.keyboard.type('x')
    await page.keyboard.press('Backspace')
  }
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => linesOf(after(page))).toEqual(edited.split('\n'))
  expect(readFileSync(join(root, forecast), 'utf8')).toBe(edited)
  expect(errors).toEqual([])
})

test('is a tab beside the files, closable like them, also with ⌘W', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  write(root, forecast, edited)
  write(root, 'README.md', 'sunny\n')
  await openFolders(endurance, root)

  await treeFile(page, 'README.md').click()
  await expect(fileTab(page, 'README.md')).toHaveAttribute('aria-selected', 'true')
  await compare(page, forecast)
  await compare(page, 'README.md')
  await compare(page, forecast)

  await expect(editorTabs(page)).toHaveCount(3)
  await expect(diffTab(page, 'useForecast.ts')).toHaveAttribute('aria-selected', 'true')
  await expect(fileTab(page, 'README.md')).toHaveAttribute('aria-selected', 'false')
  await expect(fileEditor(page)).toHaveCount(0)
  await expect(page.getByTestId('breadcrumb')).toHaveCount(0)
  await expect(page.getByTestId('cursor-position')).toHaveCount(0)

  await fileTab(page, 'README.md').click()
  await expect(view(page)).toHaveCount(0)
  await expect(fileEditor(page)).toHaveText('sunny')
  await expect(page.getByTestId('cursor-position')).toBeVisible()

  // The keys of the tab list go over both kinds.
  await fileTab(page, 'README.md').press('ArrowRight')
  await expect(diffTab(page, 'useForecast.ts')).toBeFocused()
  await expect(view(page)).toBeVisible()
  await page.keyboard.press('End')
  await expect(diffTab(page, 'README.md')).toBeFocused()
  await expect.poll(() => linesOf(after(page))).toEqual(['sunny', ''])

  // ⌘W closes the comparison in front, and only that.
  await clickMenu(app, 'close-file-tab')
  await expect(editorTabs(page)).toHaveCount(2)
  await expect(diffTab(page, 'useForecast.ts')).toHaveAttribute('aria-selected', 'true')
  await diffTab(page, 'useForecast.ts').press('Delete')
  await expect(editorTabs(page)).toHaveCount(1)
  await expect(fileTab(page, 'README.md')).toBeFocused()
  await expect(fileEditor(page)).toHaveText('sunny')

  // Also with the focus in the list, where a click leaves it, and with the cross.
  await compare(page, forecast)
  await expect(checkbox(page, forecast)).toBeFocused()
  await clickMenu(app, 'close-file-tab')
  await expect(editorTabs(page)).toHaveCount(1)
  await expect(fileTab(page, 'README.md')).toHaveAttribute('aria-selected', 'true')
  await compare(page, forecast)
  await view(page).locator('.cm-merge-b .cm-content').click()
  await clickMenu(app, 'close-file-tab')
  await expect(editorTabs(page)).toHaveCount(1)
  await expect(fileEditor(page), 'the cursor is back in the file').toBeFocused()
  await compare(page, forecast)
  await page.getByTitle('useForecast.ts: Vergleich schließen').click()
  await expect(editorTabs(page)).toHaveCount(1)

  // Without any file, the comparison still has its place.
  await compare(page, forecast)
  await page.getByTitle('README.md schließen').click()
  await expect(editorTabs(page)).toHaveCount(1)
  await expect(view(page)).toBeVisible()
  await clickMenu(app, 'close-file-tab')
  await expect(page.getByText('Keine Datei geöffnet.')).toBeVisible()
  expect(errors).toEqual([])
})

test('closes comparisons from the context menu of a tab, like files', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  write(root, forecast, edited)
  write(root, 'README.md', 'sunny\n')
  await openFolders(endurance, root)
  const menuItem = (name: string): Locator =>
    page.getByRole('menu').getByRole('menuitem', { name, exact: true })

  await treeFile(page, 'README.md').click()
  await compare(page, forecast)
  await compare(page, 'README.md')
  await expect(editorTabs(page)).toHaveCount(3)

  // "Schließen" on a comparison that is not in front.
  await diffTab(page, 'useForecast.ts').click({ button: 'right' })
  await expect(page.getByRole('menu')).toHaveAccessibleName('Aktionen für useForecast.ts')
  await menuItem('Schließen').click()
  await expect(editorTabs(page)).toHaveCount(2)
  await expect(diffTab(page, 'useForecast.ts')).toHaveCount(0)

  // "Andere schließen" on a file takes the comparison with it.
  await compare(page, forecast)
  await expect(editorTabs(page)).toHaveCount(3)
  await fileTab(page, 'README.md').click({ button: 'right' })
  await menuItem('Andere schließen').click()
  await expect(editorTabs(page)).toHaveCount(1)
  await expect(fileTab(page, 'README.md')).toBeVisible()

  // "Alle schließen" on a comparison.
  await compare(page, forecast)
  await diffTab(page, 'useForecast.ts').click({ button: 'right' })
  await menuItem('Alle schließen').click()
  await expect(editorTabs(page)).toHaveCount(0)
  await expect(page.getByText('Keine Datei geöffnet.')).toBeVisible()
  expect(errors).toEqual([])
})

test('follows the disk, and leaves unsaved text out of it', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  write(root, forecast, edited)
  await openFolders(endurance, root)
  await compare(page, forecast)
  await expect(after(page).locator('.cm-changedText')).toHaveText('48')

  // What Claude or a terminal does, while the keyboard is in one of the sides.
  await after(page).locator('.cm-content').focus()
  writeFileSync(join(root, forecast), original.replace('hours = 24', 'hours = 96'))
  await expect(after(page).locator('.cm-changedText')).toHaveText('96')
  await expect(after(page).locator('.cm-content')).toBeFocused()

  await openButton(page).click()
  await expect(view(page)).toHaveCount(0)
  await expect(fileTab(page, 'useForecast.ts')).toHaveAttribute('aria-selected', 'true')
  await expect(fileEditor(page)).toBeFocused()
  await page.keyboard.type('// unsaved ')
  await diffTab(page, 'useForecast.ts').click()
  await expect(view(page)).toContainText('ungespeicherte Änderungen')
  await expect(after(page)).not.toContainText('unsaved')
  // ⌘S does not save a file that is not in front. There is nothing to wait for, so the test
  // gives a save the time it would need.
  await page.keyboard.press('ControlOrMeta+s')
  await page.waitForTimeout(500)
  expect(readFileSync(join(root, forecast), 'utf8')).not.toContain('unsaved')
  await expect(view(page)).toContainText('ungespeicherte Änderungen')

  await fileTab(page, 'useForecast.ts (nicht gespeichert)').click()
  await page.keyboard.press('ControlOrMeta+s')
  await expect(fileTab(page, 'useForecast.ts')).toBeVisible()
  await diffTab(page, 'useForecast.ts').click()
  await expect(after(page)).toContainText('// unsaved')
  await expect(view(page)).not.toContainText('ungespeicherte Änderungen')

  git(root, 'commit', '--quiet', '--all', '--message=done')
  await expect(view(page)).toContainText('Hier gibt es keine Änderung mehr')
  await expect(view(page).locator('.cm-editor')).toHaveCount(0)
  await expect(openButton(page)).toBeEnabled()
  // And back again.
  const committed = readFileSync(join(root, forecast), 'utf8')
  write(root, forecast, committed.replace('hours = 96', 'hours = 24'))
  await expect(changedLines(after(page))).toHaveText(['export const hours = 24'])
  await expect(changedLines(before(page))).toHaveText(['export const hours = 96'])

  // While its tab is behind.
  await fileTab(page, 'useForecast.ts').click()
  git(root, 'restore', forecast)
  await diffTab(page, 'useForecast.ts').click()
  await expect(view(page)).toContainText('Hier gibt es keine Änderung mehr')
  expect(errors).toEqual([])
})

test('says what new, deleted, renamed, binary, foreign and huge files are', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', {
    'gone.txt': 'gone\n',
    'old-name.txt': 'same\ncontent\n',
    'image.bin': 'text\n',
    'latin.txt': 'text\n',
    'huge.txt': 'text\n',
    'windows.txt': 'a\nb\n',
  })
  write(root, 'new.txt', 'brand new\n')
  rmSync(join(root, 'gone.txt'))
  git(root, 'mv', 'old-name.txt', 'new-name.txt')
  writeFileSync(join(root, 'image.bin'), Buffer.from([0, 1, 2]))
  writeFileSync(join(root, 'latin.txt'), Buffer.from([0x67, 0xfc]))
  write(root, 'huge.txt', 'x'.repeat(2 * 1024 * 1024 + 1))
  write(root, 'windows.txt', 'a\r\nb\r\n')
  await openFolders(endurance, root)

  await compare(page, 'new.txt')
  await expect(view(page).getByTestId('git-diff-before')).toHaveText(
    'Letzter Commit: gibt es nicht',
  )
  await expect.poll(() => linesOf(after(page))).toEqual(['brand new', ''])
  await expect(changedLines(after(page))).toHaveText(['brand new'])
  // All of it is new: no part of a line is marked on top.
  await expect(after(page).locator('.cm-changedText')).toHaveCount(0)

  await compare(page, 'gone.txt')
  await expect(view(page).getByTestId('git-diff-after')).toHaveText('Auf der Platte: gelöscht')
  await expect(changedLines(before(page))).toHaveText(['gone'])
  await expect(openButton(page)).toBeDisabled()

  await compare(page, 'new-name.txt')
  await expect(view(page).getByTestId('git-diff-path')).toHaveText('old-name.txt → new-name.txt')
  await expect(view(page)).toContainText('Kein Unterschied im Inhalt.')
  await expect(view(page)).toContainText('Die Datei wurde umbenannt.')
  await expect(openButton(page)).toBeEnabled()

  await compare(page, 'image.bin')
  await expect(view(page)).toContainText('Binärdatei')
  await compare(page, 'latin.txt')
  await expect(view(page)).toContainText('nicht in UTF-8')
  await compare(page, 'huge.txt')
  await expect(view(page)).toContainText('zu groß für den Vergleich')
  await expect(view(page).locator('.cm-editor')).toHaveCount(0)
  await compare(page, 'windows.txt')
  await expect(view(page)).toContainText('Zeilenenden: vorher LF, nachher CRLF.')
  await expect(view(page)).toContainText('Kein Unterschied im Inhalt.')
  expect(errors).toEqual([])
})

test('shows a conflict with its markers', async ({ endurance }) => {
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

  await compare(page, 'a.txt')

  await expect(view(page)).toContainText('Ungelöster Konflikt')
  await expect.poll(() => linesOf(before(page))).toEqual(['ours', ''])
  await expect(after(page)).toContainText('<<<<<<< HEAD')
  await expect(after(page)).toContainText('>>>>>>> other')
  expect(errors).toEqual([])
})

test('shows a file as a commit changed it, for the history', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  const first = git(root, 'rev-parse', 'HEAD')
  write(root, forecast, edited)
  git(root, 'commit', '--quiet', '--all', '--message=longer')
  const second = git(root, 'rev-parse', 'HEAD')
  await openFolders(endurance, root)

  await openDiffOfCommit(page, root, second, forecast)

  const tab = editorTabs(page).filter({ hasText: 'useForecast.ts' })
  await expect(tab).toContainText(second.slice(0, 7))
  await expect(view(page).getByTestId('git-diff-before')).toHaveText(
    `Vor Commit ${second.slice(0, 7)}`,
  )
  await expect(view(page).getByTestId('git-diff-after')).toHaveText(
    `Commit ${second.slice(0, 7)}`,
  )
  await expect(changedLines(before(page))).toHaveText(['export const hours = 24'])
  await expect(changedLines(after(page))).toHaveText(['export const hours = 48'])
  await expect(openButton(page)).toBeEnabled()

  await openDiffOfCommit(page, root, first, forecast)
  await expect(view(page)).toContainText('Der erste Commit')
  await expect(editorTabs(page)).toHaveCount(2)
  await expect.poll(() => linesOf(after(page))).toEqual(original.split('\n'))
  expect(errors).toEqual([])
})

test('stays usable with a long file, many changes and a very long line', async ({
  endurance,
}) => {
  test.slow()
  const { page, errors } = endurance
  const lines = Array.from({ length: 40_000 }, (_, index) => `const value${index} = ${index}`)
  const changed = lines.map((line, index) => (index % 400 === 200 ? `${line} // new` : line))
  const many = lines.map((line, index) => (index % 6 === 1 ? `${line} // new` : line))
  const root = createRepository(endurance, 'weather', {
    'long.ts': `${lines.join('\n')}\n`,
    'many.ts': `${lines.join('\n')}\n`,
    'min.js': `${'a=1;'.repeat(300_000)}\n`,
  })
  write(root, 'long.ts', `${changed.join('\n')}\n`)
  write(root, 'many.ts', `${many.join('\n')}\n`)
  write(root, 'min.js', `${'a=1;'.repeat(150_000)}b=2;${'a=1;'.repeat(150_000)}\n`)
  await openFolders(endurance, root)

  /** Until the comparison is drawn, and the window answers again. */
  const timed = async (path: string, shown: () => Promise<void>): Promise<number> => {
    const start = Date.now()
    await compare(page, path)
    await shown()
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    return Date.now() - start
  }

  const first = await timed('long.ts', () =>
    expect(changedLines(after(page)).first()).toHaveText('const value200 = 200 // new'),
  )
  // The unchanged stretches are folded away, and open on a click.
  const folded = after(page).locator('.cm-collapsedLines')
  await expect(folded.first()).toHaveText('197 unveränderte Zeilen')
  await folded.first().click()
  await expect(after(page)).toContainText('const value0 = 0')

  // Where the user was is kept while another tab is in front.
  const scroller = view(page).locator('.cm-mergeView')
  await diffTab(page, 'long.ts').click()
  await scroller.evaluate((element) => (element.scrollTop = 900))
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(900)
  const second = await timed('many.ts', () =>
    expect(changedLines(after(page)).first()).toBeVisible(),
  )
  await diffTab(page, 'long.ts').click()
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(900)

  const third = await timed('min.js', () =>
    expect(after(page).locator('.cm-line').first()).toBeVisible(),
  )
  console.log(`drawn after ${first} ms, ${second} ms (many changes), ${third} ms (long line)`)
  expect(Math.max(first, second, third)).toBeLessThan(8000)
  expect(errors).toEqual([])
})

/** Sixty lines with three separate changes: line 10 changed, line 30 gone, a line new after 50. */
const longOriginal = Array.from({ length: 60 }, (_, index) => `line ${index + 1}`)
const longEdited = longOriginal
  .map((line) => (line === 'line 10' ? 'line 10 changed' : line))
  .filter((line) => line !== 'line 30')
  .flatMap((line) => (line === 'line 50' ? [line, 'added line'] : [line]))

const folded = (side: Locator): Locator => side.locator('.cm-collapsedLines')
const announcement = (page: Page): Locator => view(page).getByTestId('git-diff-announce')

test('opens the folded lines with a button that the keyboard reaches (IDE-168)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', { 'long.txt': `${longOriginal.join('\n')}\n` })
  write(root, 'long.txt', `${longEdited.join('\n')}\n`)
  await openFolders(endurance, root)
  await compare(page, 'long.txt')

  const expand = view(page).getByRole('button', { name: 'Alle Zeilen zeigen' })
  await expect(folded(after(page)).first()).toBeVisible()
  await expect(expand).toHaveAttribute('aria-pressed', 'false')

  await expand.focus()
  await page.keyboard.press('Enter')
  await expect(expand).toHaveAttribute('aria-pressed', 'true')
  await expect(folded(before(page))).toHaveCount(0)
  await expect(folded(after(page))).toHaveCount(0)
  await expect(after(page)).toContainText('line 20')

  await page.keyboard.press('Space')
  await expect(expand).toHaveAttribute('aria-pressed', 'false')
  await expect(folded(after(page)).first()).toBeVisible()
  expect(errors).toEqual([])
})

test('marks changes with a sign, jumps between them by key and says where it is (IDE-169)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', { 'long.txt': `${longOriginal.join('\n')}\n` })
  write(root, 'long.txt', `${longEdited.join('\n')}\n`)
  await openFolders(endurance, root)
  await compare(page, 'long.txt')
  await expect(changedLines(after(page)).first()).toHaveText('line 10 changed')

  // The sides say which version they show.
  await expect(before(page).locator('.cm-content')).toHaveAttribute(
    'aria-label',
    'Vorher: Letzter Commit',
  )
  await expect(after(page).locator('.cm-content')).toHaveAttribute(
    'aria-label',
    'Nachher: Auf der Platte',
  )
  // A sign in the strip beside the lines, and an underline in the changed parts.
  const sign = (side: Locator): Promise<string> =>
    side
      .locator('.cm-changedLineGutter')
      .first()
      .evaluate((element) => getComputedStyle(element, '::before').content)
  expect(await sign(before(page))).toBe('"−"')
  expect(await sign(after(page))).toBe('"+"')
  expect(
    await after(page)
      .locator('.cm-changedText')
      .first()
      .evaluate((element) => getComputedStyle(element).textDecorationLine),
  ).toBe('underline')

  const says = (text: string): Promise<void> => expect(announcement(page)).toHaveText(text)
  await after(page).locator('.cm-content').focus()
  await page.keyboard.press('F7')
  await says('Änderung 1 von 3: Zeile 10 geändert')
  await page.keyboard.press('F7')
  await says('Änderung 2 von 3: Zeile 30 entfernt, nur im Vorher')
  await page.keyboard.press('F7')
  await says('Änderung 3 von 3: Zeile 50 hinzugefügt')
  await expect(after(page).locator('.cm-line', { hasText: 'added line' })).toBeInViewport()
  await page.keyboard.press('F7')
  await says('Änderung 1 von 3: Zeile 10 geändert')
  await page.keyboard.press('Shift+F7')
  await says('Änderung 3 von 3: Zeile 50 hinzugefügt')
  await page.keyboard.press('Shift+F7')
  await says('Änderung 2 von 3: Zeile 30 entfernt, nur im Vorher')

  // The buttons in the bar do the same, from where the cursor is.
  await view(page).getByRole('button', { name: 'Nächste Änderung' }).click()
  await says('Änderung 3 von 3: Zeile 50 hinzugefügt')
  await view(page).getByRole('button', { name: 'Vorige Änderung' }).click()
  await says('Änderung 2 von 3: Zeile 30 entfernt, nur im Vorher')
  expect(errors).toEqual([])
})
