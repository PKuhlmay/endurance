import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clickMenu, expect, test } from './harness'

/*
 * The menu and the keys (IDE-170). A menu item asks the page to do what its key does where the
 * focus is; the native menu cannot be clicked from a test, so the item is chosen in the main
 * process, as the other specs do.
 */

const manifest = [
  '{',
  '  "name": "demo",',
  '  "scripts": {',
  '    "hello": "echo hello > ran.txt"',
  '  }',
  '}',
  '',
].join('\n')

const live = (page: Page): Locator => page.getByTestId('live-polite')
const terminalTabs = (page: Page): Locator =>
  page
    .getByTestId('terminal-pane')
    .filter({ visible: true })
    .getByRole('tablist', { name: 'Offene Terminals' })
    .getByRole('tab')

test('opens the keyboard overview from the menu, with the keys of this platform', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await expect(page.getByTestId('start-screen')).toBeVisible()

  await clickMenu(app, 'keyboard-overview')

  const overview = page.getByTestId('keyboard-overview')
  await expect(overview).toBeVisible()
  await expect(overview.getByRole('heading', { name: 'Tastaturübersicht', level: 2 })).toBeVisible()
  // The same list as the menu: a function of the menu is in it, with its keys.
  const row = overview.locator('[data-shortcut="quickOpen"]')
  await expect(row).toContainText('Datei suchen…')
  await expect(row.locator('kbd')).toHaveText(process.platform === 'darwin' ? '⌘P' : 'Strg+P')
  await expect(overview.locator('[data-shortcut="leaveEditor"] kbd')).toHaveText('Esc, dann Tab')
  await expect(overview.locator('[data-shortcut="showAllLines"]')).toContainText('Alle Zeilen zeigen')

  await page.keyboard.press('Escape')
  await expect(overview).toBeHidden()
  expect(errors).toEqual([])
})

test('says why a function of the menu does nothing where the focus is', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await endurance.openProjects('demo')

  // Nothing is open in an editor: there is no problem to go to.
  await clickMenu(app, 'shortcut-nextProblem')

  await expect(live(page)).toHaveText('„Nächstes Problem, mit seinem Text“ geht hier gerade nicht.')
  expect(errors).toEqual([])
})

test('searches for a file from the menu, as the key does', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await endurance.openProjects('demo')

  await clickMenu(app, 'shortcut-quickOpen')

  await expect(page.getByRole('dialog', { name: /Datei suchen/ })).toBeVisible()
  expect(errors).toEqual([])
})

test('runs the script of the line of the cursor, from the menu and from the key', async ({ endurance }) => {
  const { app, page, errors } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  writeFileSync(join(root, 'package.json'), manifest)
  writeFileSync(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n")
  await page.getByTestId('area-files').getByRole('treeitem', { name: /^package\.json/ }).click()
  const editor = page.getByRole('textbox', { name: 'package.json', exact: true })
  await expect(editor).toBeVisible()
  // The editor tells how to leave it, which Tab would not.
  await expect(editor).toHaveAttribute('aria-description', /drücke Escape, dann Tab/)

  await editor.locator('.cm-line', { hasText: '"hello"' }).click()
  await clickMenu(app, 'shortcut-runScript')
  await expect(terminalTabs(page).filter({ hasText: /^hello/ })).toHaveCount(1)
  // The end of the script is said as well, and the last text wins: not in the middle of the next.
  await expect(live(page)).toHaveText('„hello“ ist beendet.', { timeout: 30_000 })

  // The same by key; a line without a script says so.
  await editor.locator('.cm-line', { hasText: '"name"' }).click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+F10' : 'Control+Shift+F10')
  await expect(live(page)).toHaveText('In dieser Zeile steht kein Script.')
  await expect(terminalTabs(page).filter({ hasText: /^hello/ })).toHaveCount(1)
  expect(errors).toEqual([])
})

test('opens the menu of the project folder in an empty tree from the keyboard', async ({ endurance }) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')
  const tree = page.getByTestId('area-files').getByRole('tree')
  await expect(page.getByTestId('area-files').getByText('Der Ordner ist leer.')).toBeVisible()

  await tree.focus()
  await page.keyboard.press('Shift+F10')

  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Neue Datei' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(tree).toBeFocused()
  expect(errors).toEqual([])
})

/*
 * The menu of text fields and of the editor (IDE-196). A native menu cannot be read from a test,
 * so the main process is told to keep what would be shown, and nothing is shown.
 */
interface Shown {
  items: { role?: string; label: string; enabled: boolean }[]
}
const shown = (app: ElectronApplication): Promise<Shown[]> =>
  app.evaluate(() => (globalThis as unknown as { textMenus: Shown[] }).textMenus)

async function recordMenus(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ Menu }) => {
    const record: Shown[] = []
    ;(globalThis as unknown as { textMenus: Shown[] }).textMenus = record
    Menu.prototype.popup = function (this: Electron.Menu) {
      record.push({
        items: this.items
          .filter((item) => item.type !== 'separator')
          .map((item) => ({ role: item.role, label: item.label, enabled: item.enabled })),
      })
    }
  })
}

test('offers cut, copy and paste with a right click in a text field and in the editor, and with the keys', async ({
  endurance,
}) => {
  const { app, page, errors } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  writeFileSync(join(root, 'a.ts'), 'const a = 1\n')
  await recordMenus(app)

  // A text field: the name field of the quick open dialog.
  await clickMenu(app, 'shortcut-quickOpen')
  const field = page.getByRole('combobox', { name: 'Dateiname' })
  await field.fill('hello')
  await field.click({ button: 'right' })
  await expect.poll(async () => (await shown(app)).length).toBe(1)
  expect((await shown(app))[0]?.items).toEqual([
    { role: 'cut', label: 'Ausschneiden', enabled: false },
    { role: 'copy', label: 'Kopieren', enabled: false },
    { role: 'paste', label: 'Einfügen', enabled: expect.any(Boolean) },
    { role: 'selectall', label: 'Alles auswählen', enabled: true },
  ])

  // With text selected, the menu cuts and copies; the key opens it, too.
  await field.press('ControlOrMeta+A')
  await page.keyboard.press('Shift+F10')
  await expect.poll(async () => (await shown(app)).length).toBe(2)
  expect((await shown(app))[1]?.items.slice(0, 2)).toEqual([
    { role: 'cut', label: 'Ausschneiden', enabled: true },
    { role: 'copy', label: 'Kopieren', enabled: true },
  ])
  await page.keyboard.press('Escape')

  // The editor.
  await page.getByTestId('area-files').getByRole('treeitem', { name: /^a\.ts/ }).click()
  const editor = page.getByRole('textbox', { name: 'a.ts', exact: true })
  await expect(editor).toBeVisible()
  await editor.click({ button: 'right' })
  await expect.poll(async () => (await shown(app)).length).toBe(3)
  expect((await shown(app))[2]?.items.map((item) => item.label)).toEqual([
    'Ausschneiden',
    'Kopieren',
    'Einfügen',
    'Alles auswählen',
  ])
  await editor.press('ControlOrMeta+A')
  await page.keyboard.press('ContextMenu')
  await expect.poll(async () => (await shown(app)).length).toBe(4)
  expect((await shown(app))[3]?.items[0]).toEqual({ role: 'cut', label: 'Ausschneiden', enabled: true })

  // The terminal has none: a menu that cuts from a shell makes no sense.
  await page.getByTestId('terminal-pane').filter({ visible: true }).click({ button: 'right' })
  await page.waitForTimeout(200)
  expect(await shown(app)).toHaveLength(4)
  expect(errors).toEqual([])
})
