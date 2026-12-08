import type { Locator, Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRepository, expect, git, openFolders, test, write } from './git-fixtures'
import { documentStart } from './platform'

const forecast = [
  "import { ref } from 'vue'",
  '',
  'export function useForecast() {',
  '  const hours = ref(0)',
  '  return { hours }',
  '}',
  '',
].join('\n')

const sample = {
  'app/composables/useForecast.ts': forecast,
  'app/components/ForecastChart.vue': '<template />\n',
  'README.md': 'weather\n',
  '.gitignore': 'ignored.log\n',
}

/** Three new lines inside the function: one of them changes `return`. */
const edited = [
  "import { ref } from 'vue'",
  '',
  'export function useForecast() {',
  '  const hours = ref(0)',
  '  const pending = ref(false)',
  '  const warmest = ref(0)',
  '  return { hours, pending, warmest }',
  '}',
  '',
].join('\n')

function prepare(root: string): void {
  write(root, 'app/composables/useForecast.ts', edited)
  write(root, 'tests/unit/useForecast.spec.ts', 'test one\ntest two\n')
  write(root, 'ignored.log', 'x\n')
}

const row = (page: Page, name: string): Locator =>
  page.getByTestId('area-files').getByRole('treeitem', { name: new RegExp(`^${name}( |,|$)`) })

async function expand(page: Page, ...names: string[]): Promise<void> {
  for (const name of names) {
    const folder = page.getByTestId('area-files').getByRole('treeitem', { name, exact: true })
    await folder.click()
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
  }
}

const editorContent = (page: Page): Locator => page.locator('.cm-content').filter({ visible: true })
/** The lines that carry the tint, by their text. */
const tinted = (page: Page): Locator => editorContent(page).locator('.cm-line.cm-gitLine')
const tintedTexts = (page: Page): Promise<string[]> =>
  tinted(page).evaluateAll((lines) => lines.map((line) => line.textContent ?? ''))
const gutterTints = (page: Page): Locator =>
  page.locator('.cm-gutterElement.cm-gitLine').filter({ visible: true })

test('marks changed and new files in the tree with a letter, a color and a text', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  prepare(root)
  await openFolders(endurance, root)
  await expand(page, 'app', 'composables', 'tests', 'unit')

  const modified = row(page, 'useForecast.ts')
  const created = row(page, 'useForecast.spec.ts')
  await expect(modified.getByRole('img', { name: 'geändert' })).toHaveText('M')
  await expect(created.getByRole('img', { name: 'neu' })).toHaveText('N')
  // Not by color alone: the row's name says it too.
  await expect(modified).toHaveAccessibleName('useForecast.ts geändert')
  await expect(created).toHaveAccessibleName('useForecast.spec.ts neu')

  // As in the design: name and letter in one color, blue for changed and green for new.
  const colors = (locator: Locator): Promise<string[]> =>
    locator.evaluate((element) => [
      getComputedStyle(element.querySelector('[data-name]') as Element).color,
      getComputedStyle(element.querySelector('[data-git]') as Element).color,
      getComputedStyle(element.querySelector('[data-git]') as Element).fontWeight,
    ])
  expect(await colors(modified)).toEqual(['rgb(29, 78, 216)', 'rgb(29, 78, 216)', '600'])
  expect(await colors(created)).toEqual(['rgb(22, 101, 52)', 'rgb(22, 101, 52)', '600'])
  // The letter sits at the right edge of the row.
  const [rowBox, letterBox] = await Promise.all([modified.boundingBox(), modified.getByRole('img').boundingBox()])
  expect((rowBox?.x ?? 0) + (rowBox?.width ?? 0) - ((letterBox?.x ?? 0) + (letterBox?.width ?? 0))).toBeLessThan(16)

  // Nothing for files without a change, ignored files, or folders (the design has no mark there).
  await expect(row(page, 'README.md').getByRole('img')).toHaveCount(0)
  await expect(row(page, 'ForecastChart.vue').getByRole('img')).toHaveCount(0)
  await expect(row(page, 'ignored.log').getByRole('img')).toHaveCount(0)
  for (const folder of ['app', 'composables', 'tests', 'unit']) {
    await expect(row(page, folder).getByRole('img')).toHaveCount(0)
  }
  expect(errors).toEqual([])
})

test('follows commits, discards and renames in the tree', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  prepare(root)
  await openFolders(endurance, root)
  await expand(page, 'app', 'composables')
  await expect(row(page, 'useForecast.ts').getByRole('img', { name: 'geändert' })).toBeVisible()

  git(root, 'add', '--all')
  git(root, 'commit', '--quiet', '--message=edited')
  await expect(row(page, 'useForecast.ts').getByRole('img')).toHaveCount(0)

  write(root, 'README.md', 'changed\n')
  await expect(row(page, 'README.md').getByRole('img', { name: 'geändert' })).toBeVisible()
  git(root, 'restore', 'README.md')
  await expect(row(page, 'README.md').getByRole('img')).toHaveCount(0)

  git(root, 'mv', 'README.md', 'README.txt')
  await expect(row(page, 'README.txt').getByRole('img', { name: 'umbenannt' })).toHaveText('R')
  expect(errors).toEqual([])
})

test('tints new and changed lines, also while typing and in the line numbers', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  prepare(root)
  await openFolders(endurance, root)
  await expand(page, 'app', 'composables')
  await row(page, 'useForecast.ts').click()

  // Compared with the last commit: two lines are new, one is changed.
  await expect
    .poll(() => tintedTexts(page))
    .toEqual([
      '  const pending = ref(false)',
      '  const warmest = ref(0)',
      '  return { hours, pending, warmest }',
    ])
  await expect(gutterTints(page)).toHaveCount(3)
  const background = (locator: Locator): Promise<string> =>
    locator.first().evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(await background(tinted(page))).toBe('rgba(35, 185, 85, 0.1)')
  expect(await background(gutterTints(page))).toBe('rgba(35, 185, 85, 0.1)')
  // The line of the cursor keeps its own tint on top of it.
  await tinted(page).first().click()
  const withCursor = await editorContent(page)
    .locator('.cm-line.cm-gitLine.cm-activeLine')
    .evaluate((element) => getComputedStyle(element).backgroundImage)
  expect(withCursor).toContain('linear-gradient')

  // Typing into a line that is not changed yet, without saving.
  await editorContent(page).locator('.cm-line', { hasText: 'const hours' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' // typed')
  await expect.poll(() => tinted(page).count()).toBe(4)
  expect(await tintedTexts(page)).toContain('  const hours = ref(0) // typed')
  await expect(gutterTints(page)).toHaveCount(4)
  // The file on disk is untouched.
  expect(readFileSync(join(root, 'app/composables/useForecast.ts'), 'utf8')).toBe(edited)

  // Typing a new line, and taking it back: the text, then the line break (twice Shift+Home
  // goes past the indentation to the start of the line).
  await page.keyboard.press('Enter')
  await page.keyboard.type('const brandNew = 1')
  await expect.poll(() => tinted(page).count()).toBe(5)
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect.poll(() => tinted(page).count()).toBe(4)
  // Undo brings the line that was changed first back to what it was.
  await expect
    .poll(async () => {
      if ((await tinted(page).count()) > 3) await page.keyboard.press('ControlOrMeta+z')
      return tinted(page).count()
    })
    .toBe(3)
  expect(errors).toEqual([])
})

test('follows commits, branch switches and discards in the editor', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', { 'f.txt': 'one\ntwo\n' })
  git(root, 'branch', 'wide')
  git(root, 'switch', '--quiet', 'wide')
  write(root, 'f.txt', 'three\none\ntwo\n')
  git(root, 'commit', '--quiet', '--all', '--message=three')
  git(root, 'switch', '--quiet', 'main')
  write(root, 'f.txt', 'three\none\ntwo\nfour\n')
  await openFolders(endurance, root)
  await row(page, 'f.txt').click()
  await expect.poll(() => tintedTexts(page)).toEqual(['three', 'four'])

  // Switching to a branch that has "three" already, with the same file in the working tree.
  git(root, 'switch', '--quiet', '--merge', 'wide')
  await expect.poll(() => tintedTexts(page)).toEqual(['four'])

  git(root, 'commit', '--quiet', '--all', '--message=four')
  await expect.poll(() => tinted(page).count()).toBe(0)
  await expect(gutterTints(page)).toHaveCount(0)

  write(root, 'f.txt', 'three\none\ntwo\nfour\nfive\n')
  await expect.poll(() => tintedTexts(page)).toEqual(['five'])
  git(root, 'restore', 'f.txt')
  await expect(editorContent(page)).toHaveText('threeonetwofour')
  await expect.poll(() => tinted(page).count()).toBe(0)
  expect(errors).toEqual([])
})

test('tints every line of a new file, and nothing of an ignored one', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  prepare(root)
  await openFolders(endurance, root)
  await expand(page, 'tests', 'unit')
  await row(page, 'useForecast.spec.ts').click()
  // The empty line after the final line break is not a line of the file.
  await expect.poll(() => tintedTexts(page)).toEqual(['test one', 'test two'])

  await row(page, 'ignored.log').click()
  await expect(editorContent(page)).toHaveText('x ')
  await expect.poll(() => tinted(page).count()).toBe(0)
  expect(errors).toEqual([])
})

test('shows nothing in a folder without a repository', async ({ endurance }) => {
  const { page, errors } = endurance
  const [root] = await endurance.openProjects('plain')
  write(root as string, 'a.txt', 'a\n')
  await expect(row(page, 'a.txt')).toBeVisible()
  await row(page, 'a.txt').click()
  await expect(editorContent(page)).toHaveText('a ')
  await expect(row(page, 'a.txt').getByRole('img')).toHaveCount(0)
  await expect.poll(() => tinted(page).count()).toBe(0)
  expect(errors).toEqual([])
})

test('stays responsive in a large file', async ({ endurance }) => {
  const { page, errors } = endurance
  const lines = Array.from({ length: 60_000 }, (_, i) => `const value${i} = compute(${i}, 'item')`)
  const root = createRepository(endurance, 'big', { 'big.ts': `${lines.join('\n')}\n` })
  const edits = lines.map((line, i) => (i % 3000 === 1500 ? `${line} // edited` : line))
  writeFileSync(join(root, 'big.ts'), `${edits.join('\n')}\n`)
  await openFolders(endurance, root)
  await row(page, 'big.ts').click()
  // Only the lines in sight are drawn, so only the edits among them are tinted.
  await editorContent(page).click()
  await page.keyboard.press(documentStart)
  await page.keyboard.press('End')
  await page.keyboard.type(' // top')
  await expect.poll(() => tinted(page).count()).toBe(1)
  expect(await tintedTexts(page)).toEqual(["const value0 = compute(0, 'item') // top"])

  // Typing keeps up: a hundred keys in well under what a delay per key would take.
  const started = Date.now()
  await page.keyboard.type('x'.repeat(100), { delay: 0 })
  expect(Date.now() - started).toBeLessThan(5000)

  // Scrolling to another edit draws its tint (after the view has taken the cursor into sight).
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  await page
    .locator('.cm-scroller')
    .filter({ visible: true })
    .evaluate((scroller) => {
      scroller.scrollTop = 1500 * 21
    })
  await expect
    .poll(() => tintedTexts(page))
    .toContain("const value1500 = compute(1500, 'item') // edited")
  expect(errors).toEqual([])
})
