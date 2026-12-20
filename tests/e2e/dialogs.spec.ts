// Windows, popovers and dialogs (IDE-153): what a press or a smaller window must not do to them.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { createRepository, expect, openFolders, test } from './git-fixtures'

const setWindowSize = (app: ElectronApplication, width: number, height: number): Promise<void> =>
  app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0]?.setSize(size.width, size.height)
  }, { width, height })

/** A press on the dialog's own border: it has the dialog as its target, like the backdrop does. */
async function pressBorder(page: Page, dialog: Locator): Promise<void> {
  const box = await dialog.boundingBox()
  if (box === null) throw new Error('The dialog is not on the page.')
  await page.mouse.click(box.x + 0.5, box.y + box.height / 2)
}

test('a press on the border of the usage popover and of quick open does not close them', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  const usage = page.getByTestId('area-status-bar').getByTestId('usage')
  const popover = page.getByTestId('usage-popover')
  await expect(usage).toHaveText(/ MB · | GB · /)
  await usage.click()
  await expect(popover).toBeVisible()
  await pressBorder(page, popover)
  await expect(popover).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()

  await page.keyboard.press('ControlOrMeta+p')
  const quickOpen = page.locator('dialog.quick-open')
  await expect(quickOpen).toBeVisible()
  await pressBorder(page, quickOpen)
  await expect(quickOpen).toBeVisible()
  // A press on the backdrop is outside, and closes it as before.
  await page.mouse.click(5, 300)
  await expect(quickOpen).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a floating window gets its own size back when the window of the app grows again', async ({
  endurance,
}) => {
  const { page, app, errors } = endurance
  const root = createRepository(endurance, 'weather', { 'a.txt': 'a\n' })
  await openFolders(endurance, root)
  await setWindowSize(app, 1200, 900)

  await page.getByTestId('toggle-worktrees').click()
  const window = page.getByTestId('worktrees-window')
  await expect(window).toBeVisible()
  const first = await window.boundingBox()
  if (first === null) throw new Error('The window is not on the page.')

  // A window of the app that is smaller than the dialog clamps it; the dialog is not resized by the user.
  await setWindowSize(app, 1200, 600)
  await expect.poll(async () => (await window.boundingBox())?.height ?? 0).toBeLessThan(first.height - 20)

  await setWindowSize(app, 1200, 900)
  await expect.poll(async () => (await window.boundingBox())?.height ?? 0).toBeCloseTo(first.height, 0)
  expect(errors).toEqual([])
})
