import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type Endurance } from './harness'
import { documentStart, shortcut } from './platform'

function put(root: string, name: string, content = 'needle\n'): void {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

/** A project that is open, with these files. */
async function projectWith(
  endurance: Endurance,
  files: Record<string, string>,
  name = 'demo',
): Promise<string> {
  const [root = ''] = await endurance.openProjects(name)
  for (const [file, content] of Object.entries(files)) put(root, file, content)
  return root
}

const trigger = (page: Page): Locator => page.getByRole('button', { name: 'Datei suchen' })
const quickOpen = (page: Page): Locator => page.getByRole('dialog', { name: 'Datei suchen' })
const nameField = (page: Page): Locator => page.getByRole('combobox', { name: 'Dateiname' })
const options = (page: Page): Locator => quickOpen(page).getByRole('option')

const rail = (page: Page, name: 'Dateien' | 'Suche im Projekt'): Locator =>
  page.getByTestId('area-tool-rail').getByRole('button', { name, exact: true })
const pane = (page: Page): Locator => page.getByRole('search', { name: 'Suche im Projekt' })
const field = (page: Page): Locator =>
  page.getByRole('searchbox', { name: 'Im Projekt suchen' })
const summary = (page: Page): Locator => pane(page).getByRole('status')
const hitsIn = (page: Page, file: string): Locator =>
  pane(page).getByRole('region', { name: file, exact: true }).getByRole('button')

const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
const cursor = (page: Page): Locator => page.getByTestId('cursor-position')
const selectedText = (page: Page): Promise<string> =>
  page.evaluate(() => window.getSelection()?.toString() ?? '')

const closeTab = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('close-file-tab')?.click())

test('opens a file by name with ⌘P, from the keyboard alone', async ({ endurance }) => {
  const { page, errors } = endurance
  await expect(trigger(page)).toHaveCount(0)
  const root = await projectWith(endurance, {
    'app/composables/useForecast.ts': 'export const forecast = 1\n',
    'app/composables/useUnits.ts': '',
    '.env': '',
    '.github/workflows/ci.yml': '',
    '.git/HEAD': '',
    '.gitignore': 'dist/\n',
    'dist/forecast.js': '',
    'node_modules/forecast/index.js': '',
  })

  await expect(trigger(page)).toContainText(shortcut('⌘P'))
  const size = await trigger(page).boundingBox()
  expect([size?.width, size?.height]).toEqual([300, 28])

  await page.keyboard.press('ControlOrMeta+p')

  await expect(nameField(page)).toBeFocused()
  await expect(options(page)).toHaveCount(5)
  await expect(options(page).locator('.name')).toHaveText([
    '.env',
    'ci.yml',
    '.gitignore',
    'useForecast.ts',
    'useUnits.ts',
  ])
  await nameField(page).fill('use')
  await expect(options(page)).toHaveCount(2)
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(nameField(page)).toHaveAttribute(
    'aria-activedescendant',
    (await options(page).nth(1).getAttribute('id')) ?? '',
  )
  await nameField(page).fill('ufcts')
  await expect(options(page)).toHaveText(['useForecast.tsapp/composables'])
  await page.keyboard.press('Enter')

  await expect(quickOpen(page)).toHaveCount(0)
  await expect(code(page, 'useForecast.ts')).toBeFocused()
  await expect(page.getByTestId('breadcrumb')).toHaveText('app › composables › useForecast.ts')

  // A new file is there the next time, and Escape gives the focus back.
  put(root, 'app/later.ts', '')
  await page.keyboard.press('ControlOrMeta+p')
  await nameField(page).fill('later')
  await expect(options(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(quickOpen(page)).toHaveCount(0)
  await expect(code(page, 'useForecast.ts')).toBeFocused()

  // The field in the title bar does the same, and starts empty.
  await trigger(page).click()
  await expect(nameField(page)).toHaveValue('')
  await nameField(page).fill('nothing like this')
  await expect(quickOpen(page).getByRole('status')).toHaveText('Keine passende Datei.')
  await expect(quickOpen(page).getByTestId('quick-open-error')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(quickOpen(page)).toBeVisible()

  // What lies behind the dialog stays as it is.
  await closeTab(endurance.app)
  // The menu's message is on its own way: it has to arrive while the dialog is still there.
  await page.waitForTimeout(500)
  await expect(quickOpen(page)).toBeVisible()
  await page.mouse.click(10, 500)
  await expect(quickOpen(page)).toHaveCount(0)
  await expect(code(page, 'useForecast.ts')).toBeVisible()
  expect(errors).toEqual([])
})

test('searches the contents and jumps to a hit at its line and column', async ({ endurance }) => {
  const { page, tempDir, errors } = endurance
  const root = await projectWith(endurance, {
    'src/umlaut.ts': 'first\r\n// grün 👋 needle here\r\n',
    'long.ts': `${'filler\n'.repeat(300)}  const needle = 1\n${'filler\n'.repeat(300)}`,
    '.env': 'KEY=needle\n',
    '.gitignore': 'ignored.txt\n',
    'ignored.txt': 'needle\n',
    'node_modules/x/index.js': 'needle\n',
    '.git/config': 'needle\n',
  })
  put(tempDir, 'outside/secret.txt')
  symlinkSync(join(tempDir, 'outside'), join(root, 'elsewhere'))
  await expect(page.getByRole('tree')).toBeVisible()
  await expect(rail(page, 'Dateien')).toHaveAttribute('aria-current', 'true')

  await rail(page, 'Suche im Projekt').click()

  await expect(field(page)).toBeFocused()
  await expect(rail(page, 'Suche im Projekt')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('tree')).toHaveCount(0)
  const left = await page.getByTestId('area-files').boundingBox()
  const results = await pane(page).boundingBox()
  expect(results?.x, 'in place of the file tree').toBe(left?.x)
  expect(results?.width).toBe(left?.width)

  await page.keyboard.type('needle')

  await expect(summary(page)).toHaveText('3 Treffer in 3 Dateien')
  await expect(pane(page).getByRole('heading')).toHaveText([
    /^\.env/,
    /^long\.ts/,
    /^umlaut\.tssrc/,
  ])
  await expect(hitsIn(page, 'src/umlaut.ts')).toHaveText('2// grün 👋 needle here')
  await expect(hitsIn(page, 'src/umlaut.ts').locator('mark')).toHaveText('needle')

  // Down from the field to the first hit, down to the last, and Return.
  await page.keyboard.press('ArrowDown')
  await expect(hitsIn(page, '.env')).toBeFocused()
  await page.keyboard.press('End')
  await expect(hitsIn(page, 'src/umlaut.ts')).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(code(page, 'umlaut.ts')).toBeFocused()
  // "// grün 👋 " is 11 positions of the editor, and 15 bytes in the file.
  await expect(cursor(page)).toHaveText('Zeile 2, Spalte 12')
  await expect.poll(() => selectedText(page)).toBe('needle')
  // The selection is drawn beneath the line of the cursor, which has to let it show through.
  await expect(code(page, 'umlaut.ts').locator('.cm-activeLine')).toHaveCSS(
    'background-color',
    /^rgba\(.+, 0\.\d+\)$/,
  )

  // Back to the search: it is as it was, and ArrowDown goes on from the same hit.
  await page.keyboard.press('ControlOrMeta+Shift+f')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue('needle')
  await page.keyboard.press('ArrowDown')
  await expect(hitsIn(page, 'src/umlaut.ts')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(hitsIn(page, 'long.ts')).toBeFocused()
  await page.keyboard.press('Enter')

  // A file that was not open yet, far down: the line is brought into sight.
  await expect(cursor(page)).toHaveText('Zeile 301, Spalte 9')
  const line = code(page, 'long.ts').locator('.cm-line.cm-activeLine')
  await expect(line).toHaveText('  const needle = 1')
  await expect(line).toBeInViewport()
  await expect.poll(() => selectedText(page)).toBe('needle')

  // And one that is open, scrolled somewhere else, behind another tab.
  await page.keyboard.press(documentStart)
  await expect(cursor(page)).toHaveText('Zeile 1, Spalte 1')
  await page.getByRole('tab', { name: 'umlaut.ts' }).click()
  await hitsIn(page, 'long.ts').click()
  await expect(cursor(page)).toHaveText('Zeile 301, Spalte 9')
  await expect(line).toBeInViewport()

  await rail(page, 'Dateien').click()
  await expect(page.getByRole('tree')).toBeVisible()
  await expect(pane(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('keeps the search of each project apart, and says what it cut off', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [first = '', second = ''] = await endurance.openProjects('first', 'second')
  put(first, 'many.txt', 'apple\n'.repeat(150))
  put(second, 'one.txt', 'banana\n')
  const projectTab = (name: string): Locator =>
    page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })

  await expect(rail(page, 'Suche im Projekt')).toBeVisible()
  await rail(page, 'Suche im Projekt').click()
  await field(page).fill('apple')
  await expect(summary(page)).toHaveText('100 Treffer in 1 Datei')
  await expect(pane(page)).toContainText('Gekürzt: weitere Treffer in dieser Datei.')

  await projectTab('second').click()
  await expect(rail(page, 'Dateien')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('tree', { name: 'Dateien von second' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Shift+f')
  await expect(field(page)).toHaveValue('')
  await expect(pane(page).getByRole('button')).toHaveCount(0)
  await field(page).fill('apple')
  await expect(summary(page)).toHaveText('Keine Treffer.')
  // ⌘P looks at the project in front.
  await page.keyboard.press('ControlOrMeta+p')
  await expect(options(page).locator('.name')).toHaveText(['one.txt'])
  await page.keyboard.press('Escape')

  await projectTab('first').click()
  await expect(field(page)).toHaveValue('apple')
  await expect(summary(page)).toHaveText('100 Treffer in 1 Datei')

  // Behind the project chooser, neither shortcut does anything.
  await rail(page, 'Dateien').click()
  await page.getByRole('button', { name: 'Projektauswahl anzeigen' }).click()
  const chooser = page.getByRole('dialog', { name: 'Projektauswahl' })
  await expect(chooser.getByRole('searchbox')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+p')
  await page.keyboard.press('ControlOrMeta+Shift+f')
  await expect(quickOpen(page)).toHaveCount(0)
  await expect(chooser.getByRole('searchbox')).toBeFocused()
  await chooser.getByRole('button', { name: 'Zurück zu den Projekten' }).click()
  await expect(rail(page, 'Dateien')).toHaveAttribute('aria-current', 'true')
  expect(errors).toEqual([])
})

test('draws only the results in sight of a long list, and the keys still reach every hit (IDE-184)', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const files: Record<string, string> = {}
  for (let index = 0; index < 2000; index++) {
    files[`f${String(index).padStart(4, '0')}.ts`] = `const needle${index} = 1\n`
  }
  await projectWith(endurance, files)
  await rail(page, 'Suche im Projekt').click()
  await field(page).fill('needle')
  await expect(summary(page)).toHaveText('2000 Treffer in 2000 Dateien')

  // A page of results, not 2,000 of them.
  const buttons = pane(page).getByRole('button')
  expect(await buttons.count()).toBeLessThan(120)
  await expect(hitsIn(page, 'f0000.ts')).toBeVisible()
  await expect(hitsIn(page, 'f1999.ts')).toHaveCount(0)

  // Down from the field to the first hit; End goes to the last one, which was not drawn.
  await page.keyboard.press('ArrowDown')
  await expect(hitsIn(page, 'f0000.ts')).toBeFocused()
  await page.keyboard.press('End')
  await expect(hitsIn(page, 'f1999.ts')).toBeFocused()
  await expect(hitsIn(page, 'f1999.ts')).toBeInViewport()
  await expect(hitsIn(page, 'f0000.ts')).toHaveCount(0)
  expect(await buttons.count()).toBeLessThan(120)

  await page.keyboard.press('ArrowUp')
  await expect(hitsIn(page, 'f1998.ts')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(hitsIn(page, 'f0000.ts')).toBeFocused()

  // Scrolling draws what comes into sight, and Tab still reaches the hit that was current.
  await pane(page).locator('.results').evaluate((element) => element.scrollTo({ top: 1000 * 48 }))
  await expect(hitsIn(page, 'f1000.ts')).toBeAttached()
  await expect(hitsIn(page, 'f0000.ts')).toBeAttached()
  await field(page).focus()
  await page.keyboard.press('ArrowDown')
  await expect(hitsIn(page, 'f0000.ts')).toBeFocused()
  expect(errors).toEqual([])
})
