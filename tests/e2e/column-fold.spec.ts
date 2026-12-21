import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, launchApp, test, type Endurance } from './harness'

// The side columns can be folded away, by a button and by a key; the state and the zoom survive a
// restart (IDE-175).

const area = (page: Page, name: string): Locator => page.getByTestId(`area-${name}`)
const leftButton = (page: Page): Locator => page.getByTestId('toggle-left-column')
const rightButton = (page: Page): Locator => page.getByTestId('toggle-right-column')
const separator = (page: Page, name: string): Locator => page.getByRole('separator', { name })

const widthOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('The element has no box')
  return Math.round(box.width)
}

const stateText = (endurance: Endurance): string => {
  const file = join(endurance.userData, 'state.json')
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

const started: ElectronApplication[] = []
test.afterEach(async () => {
  for (const app of started.splice(0)) await app.close().catch(() => undefined)
})

test.beforeEach(async ({ endurance }) => {
  writeFileSync(join(endurance.createFolder('demo'), 'main.ts'), 'export const demo = 1\n')
  await endurance.openProjects('demo')
  await expect(area(endurance.page, 'files')).toBeVisible()
  // A file in the editor, so that it has something to take the focus.
  await endurance.page.getByRole('tree').getByRole('treeitem', { name: 'main.ts', exact: true }).click()
  await expect(endurance.page.getByRole('tab', { name: 'main.ts' })).toBeVisible()
})

/** Whether the focus is on an element that is on the screen, and in none of the folded columns. */
const focusIsSomewhereToWork = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const active = document.activeElement
    return (
      active !== null &&
      active !== document.body &&
      active.getClientRects().length > 0 &&
      active.closest('[style*="display: none"]') === null
    )
  })

test('folds each column by its button and by its key, and gives its width back when it unfolds', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const filesWidth = await widthOf(area(page, 'files'))
  const claudeWidth = await widthOf(area(page, 'claude'))
  const editorWidth = await widthOf(area(page, 'editor'))
  await expect(leftButton(page)).toHaveAttribute('aria-pressed', 'true')

  await leftButton(page).click()
  await expect(area(page, 'files')).toBeHidden()
  await expect(area(page, 'changes')).toBeHidden()
  await expect(separator(page, 'Breite der linken Spalte')).toBeHidden()
  await expect(leftButton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(area(page, 'claude')).toBeVisible()
  // Both take the room: on a small screen (1024 px on a Windows runner) the right column had been
  // narrowed, and gets its own width back first.
  expect((await widthOf(area(page, 'editor'))) + (await widthOf(area(page, 'claude')))).toBe(
    editorWidth + claudeWidth + filesWidth + 1,
  )

  await page.keyboard.press('ControlOrMeta+Shift+E')
  await expect(area(page, 'files')).toBeVisible()
  await expect(leftButton(page)).toHaveAttribute('aria-pressed', 'true')
  expect(await widthOf(area(page, 'files'))).toBe(filesWidth)
  expect(await widthOf(area(page, 'editor'))).toBe(editorWidth)

  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(area(page, 'claude')).toBeHidden()
  await expect(separator(page, 'Breite der rechten Spalte')).toBeHidden()
  await expect(rightButton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(area(page, 'files')).toBeVisible()
  await rightButton(page).click()
  await expect(area(page, 'claude')).toBeVisible()
  expect(await widthOf(area(page, 'claude'))).toBe(claudeWidth)
  expect(await widthOf(area(page, 'editor'))).toBe(editorWidth)
  expect(errors).toEqual([])
})

test('keeps the folded columns across a restart, and the zoom with them', async ({ endurance }) => {
  const { app, page } = endurance
  await leftButton(page).click()
  await rightButton(page).click()
  await rightButton(page).click()
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.setZoomLevel(1)
  })
  // Between the clicks a state may be saved that has both columns folded.
  await expect
    .poll(() => stateText(endurance).replace(/\s/g, ''))
    .toContain('"foldedColumns":{"left":true,"right":false}')
  await app.close()

  const second = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  started.push(second.app)
  await expect(second.page.getByRole('tab', { name: 'demo', exact: true })).toBeVisible()
  await expect(leftButton(second.page)).toHaveAttribute('aria-pressed', 'false')
  await expect(area(second.page, 'files')).toBeHidden()
  await expect(rightButton(second.page)).toHaveAttribute('aria-pressed', 'true')
  await expect(area(second.page, 'claude')).toBeVisible()
  // Chromium keeps the zoom level of the page's origin itself; this is what the app relies on.
  const zoom = await second.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.getZoomLevel(),
  )
  expect(zoom).toBe(1)
})

test('unfolds the left column for the search and for the usages, with the cursor in the field', async ({
  endurance,
}) => {
  const { page } = endurance
  await page.keyboard.press('ControlOrMeta+Shift+E')
  await expect(area(page, 'files')).toBeHidden()

  await page.keyboard.press('ControlOrMeta+Shift+F')
  await expect(area(page, 'files')).toBeVisible()
  await expect(page.getByRole('searchbox').or(page.getByRole('textbox', { name: /Suche/ })).first()).toBeFocused()

  await leftButton(page).click()
  await expect(area(page, 'files')).toBeHidden()
  await page.getByRole('button', { name: 'Verwendungen' }).click()
  await expect(area(page, 'files')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Verwendungen' })).toHaveAttribute('aria-current', 'true')
})

test('stops at a folded column with F6, and unfolds it there', async ({ endurance }) => {
  const { page } = endurance
  await page.keyboard.press('ControlOrMeta+Shift+J')
  await page.keyboard.press('ControlOrMeta+Shift+E')
  await expect(area(page, 'files')).toBeHidden()
  await expect(area(page, 'claude')).toBeHidden()

  // Forward: project tabs, tool rail, then the file tree behind the fold.
  await page.getByRole('tab', { name: 'demo', exact: true }).focus()
  await page.keyboard.press('F6')
  await expect(area(page, 'files')).toBeHidden()
  await page.keyboard.press('F6')
  await expect(area(page, 'files')).toBeVisible()
  await expect(leftButton(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(area(page, 'files').locator(':focus')).toHaveCount(1)
  await expect(area(page, 'claude')).toBeHidden()

  // Backwards from the status bar, which is the first stop before Claude.
  await page.keyboard.press('Shift+F6')
  await page.keyboard.press('Shift+F6')
  await page.keyboard.press('Shift+F6')
  for (let step = 0; step < 4 && (await area(page, 'claude').isHidden()); step += 1) {
    await page.keyboard.press('Shift+F6')
  }
  await expect(area(page, 'claude')).toBeVisible()
  await expect(rightButton(page)).toHaveAttribute('aria-pressed', 'true')
})

test('moves the focus out of the column that is folded under it, to the editor', async ({
  endurance,
}) => {
  const { page } = endurance
  await area(page, 'files').getByRole('tree').focus()
  await expect(area(page, 'files').locator(':focus')).toHaveCount(1)

  await page.keyboard.press('ControlOrMeta+Shift+E')

  await expect(area(page, 'files')).toBeHidden()
  await expect.poll(() => focusIsSomewhereToWork(page)).toBe(true)
  await expect(area(page, 'editor').locator(':focus')).toHaveCount(1)
})
