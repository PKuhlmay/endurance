import type { Locator, Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'
import { createRepository, openFolders, test as gitTest, write } from './git-fixtures'

/*
 * The play icons in the gutter of a package.json (IDE-79). Scripts run with the real package
 * manager of the machine, as the lockfile of the test project names it: pnpm, which also runs
 * these tests.
 */

const manifest = [
  '{',
  '  "name": "demo",',
  '  "scripts": {',
  '    "hello": "echo ran-$npm_config_user_agent > ran.txt",',
  '    "other": "echo other > other.txt"',
  '  },',
  '  "config": { "scripts": { "nested": "echo no" } }',
  '}',
  '',
].join('\n')

const lockfile = "lockfileVersion: '9.0'\n"

const tree = (page: Page): Locator => page.getByTestId('area-files')
const treeRow = (page: Page, name: string): Locator =>
  tree(page).getByRole('treeitem', { name: new RegExp(`^${name.replace(/\./g, '\\.')}( |,|$)`) })
const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
const icons = (page: Page): Locator => page.locator('.cm-runScript').filter({ visible: true })
const iconNames = (page: Page): Promise<string[]> =>
  icons(page).evaluateAll((all) => all.map((icon) => icon.getAttribute('aria-label') ?? ''))
const terminalTabs = (page: Page): Locator =>
  page
    .getByTestId('terminal-pane')
    .filter({ visible: true })
    .getByRole('tablist', { name: 'Offene Terminals' })
    .getByRole('tab')

async function openInEditor(page: Page, name: string): Promise<void> {
  await treeRow(page, name).click()
  await expect(code(page, name)).toBeVisible()
}

test('shows a green play icon at each script of a package.json and runs it in a new tab', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  writeFileSync(join(root, 'package.json'), manifest)
  writeFileSync(join(root, 'pnpm-lock.yaml'), lockfile)
  await openInEditor(page, 'package.json')

  // Only the entries directly under the top-level "scripts", with a name and a tooltip.
  await expect.poll(() => iconNames(page)).toEqual(['Script hello ausführen', 'Script other ausführen'])
  const hello = icons(page).first()
  await expect(hello).toHaveAttribute('title', 'Script hello ausführen')
  await expect(page.getByLabel('Script hello ausführen')).toBeVisible()
  // The green of the tokens, in the light palette.
  await expect(hello).toHaveCSS('color', 'rgb(21, 128, 61)')

  await hello.click()

  // A new tab, named like the script, beside the shell; the project's manager ran it there.
  await expect(terminalTabs(page).filter({ hasText: /^hello/ })).toHaveCount(1)
  await expect(terminalTabs(page).filter({ hasText: /^hello/ })).toHaveAttribute('aria-selected', 'true')
  await expect(terminalTabs(page)).toHaveCount(2)
  const ran = join(root, 'ran.txt')
  await expect
    .poll(() => (existsSync(ran) ? readFileSync(ran, 'utf8') : ''))
    .toMatch(/^ran-pnpm\//)
  expect(errors).toEqual([])
})

test('runs a script of a package.json in a subfolder in that folder', async ({ endurance }) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  mkdirSync(join(root, 'packages/web'), { recursive: true })
  writeFileSync(join(root, 'packages/web/package.json'), manifest)
  // The lockfile of a workspace is at its root.
  writeFileSync(join(root, 'pnpm-lock.yaml'), lockfile)
  await treeRow(page, 'packages').click()
  await treeRow(page, 'web').click()
  await openInEditor(page, 'package.json')

  await icons(page).nth(1).click()

  const written = join(root, 'packages/web/other.txt')
  await expect.poll(() => existsSync(written)).toBe(true)
  expect(existsSync(join(root, 'other.txt'))).toBe(false)
  expect(errors).toEqual([])
})

test('follows the typing, and runs what is saved', async ({ endurance }) => {
  const { page } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  writeFileSync(join(root, 'package.json'), manifest)
  writeFileSync(join(root, 'pnpm-lock.yaml'), lockfile)
  await openInEditor(page, 'package.json')
  await expect(icons(page)).toHaveCount(2)

  // A new script in a new line: while the text is not valid JSON there is no icon at all.
  await code(page, 'package.json').locator('.cm-line', { hasText: '"hello"' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('"added": "echo added > added.txt",')
  await expect
    .poll(() => iconNames(page))
    .toEqual(['Script hello ausführen', 'Script added ausführen', 'Script other ausführen'])

  // Not saved yet: the file on disk has no such script, so nothing starts.
  await page.getByLabel('Script added ausführen').click()
  await expect(terminalTabs(page).filter({ hasText: /^added/ })).toContainText('nicht gestartet')
  expect(existsSync(join(root, 'added.txt'))).toBe(false)

  // The script run took the cursor into its terminal: back to the text to save it.
  await code(page, 'package.json').locator('.cm-line', { hasText: '"added"' }).click()
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByRole('tab', { name: 'package.json', exact: true })).toBeVisible()
  await page.getByLabel('Script added ausführen').click()
  await expect.poll(() => existsSync(join(root, 'added.txt'))).toBe(true)

  // Its text deleted again: the icon goes.
  await code(page, 'package.json').locator('.cm-line', { hasText: '"added"' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Backspace')
  await expect.poll(() => iconNames(page)).toEqual(['Script hello ausführen', 'Script other ausführen'])
})

test('shows no icon for other files, and none while the package.json is not valid JSON', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  mkdirSync(join(root, 'broken'))
  mkdirSync(join(root, 'valid'))
  writeFileSync(join(root, 'tsconfig.json'), manifest)
  writeFileSync(join(root, 'broken/package.json'), manifest.replace('"hello"', '"hello",,'))
  writeFileSync(join(root, 'valid/package.json'), manifest)

  await openInEditor(page, 'tsconfig.json')
  await expect(icons(page)).toHaveCount(0)

  await treeRow(page, 'broken').click()
  await openInEditor(page, 'package.json')
  await expect(icons(page)).toHaveCount(0)

  // The same text without the error has its icons: the folders are in alphabetical order.
  await treeRow(page, 'valid').click()
  await tree(page).getByRole('treeitem', { name: /^package\.json/ }).last().click()
  await expect.poll(() => iconNames(page)).toHaveLength(2)
  expect(errors).toEqual([])
})

gitTest('sits beside the git markers of the gutter, left of the line numbers', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', { 'package.json': manifest })
  // A new script and a changed one, against the commit.
  write(
    root,
    'package.json',
    manifest.replace('"echo other > other.txt"', '"echo other > other.txt",\n    "extra": "echo extra"'),
  )
  await openFolders(endurance, root)
  await openInEditor(page, 'package.json')

  await expect.poll(() => iconNames(page)).toHaveLength(3)
  const tinted = page.locator('.cm-gutterElement.cm-gitLine').filter({ visible: true })
  await expect.poll(() => tinted.count()).toBeGreaterThan(0)
  // The icon and the line number of a changed script line are both tinted, and do not overlap.
  const extra = page.getByLabel('Script extra ausführen')
  const box = await extra.boundingBox()
  const numbers = await page
    .locator('.cm-lineNumbers .cm-gutterElement')
    .filter({ visible: true, hasText: '6' })
    .first()
    .boundingBox()
  expect(box).not.toBeNull()
  expect(numbers).not.toBeNull()
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((numbers?.x ?? 0) + 1)
  expect(Math.abs((box?.y ?? 0) - (numbers?.y ?? 0))).toBeLessThan(10)
  const runGutterTints = page.locator('.cm-runGutter .cm-gutterElement.cm-gitLine').filter({ visible: true })
  await expect(runGutterTints).not.toHaveCount(0)
  expect(errors).toEqual([])
})
