import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'

/*
 * What the system settings "reduce motion" and "forced colors" do to the window (IDE-164).
 */

const tree = (page: Page) => page.getByTestId('area-files').getByRole('tree')

test('no animation runs when the system asks for less motion, the cursor of the editor included', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('ide')
  writeFileSync(join(root, 'notes.txt'), 'first line\n')
  await tree(page).getByRole('treeitem', { name: 'notes.txt' }).dblclick()
  const editor = page.getByTestId('area-editor').locator('.cm-editor')
  await editor.locator('.cm-content').click()
  await expect(editor).toHaveClass(/cm-focused/)
  const cursor = editor.locator('.cm-cursorLayer')
  const cycles = (): Promise<string> => cursor.evaluate((layer) => getComputedStyle(layer).animationIterationCount)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  expect(await cycles()).toBe('infinite')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await cycles()).toBe('1')
  expect(errors).toEqual([])
})

test('in forced colors, a pressed button, a chosen row, the active tab, a focused menu entry and a focused separator keep a mark', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('ide')
  writeFileSync(join(root, 'notes.txt'), 'first line\n')
  const row = tree(page).getByRole('treeitem', { name: 'notes.txt' })
  await row.dblclick()
  await expect(page.getByTestId('area-editor').locator('.cm-editor')).toBeVisible()
  await page.emulateMedia({ forcedColors: 'active' })

  // The system takes the colors and the shadows. What is left of a mark is an outline.
  const outline = (selector: string): Promise<string> =>
    page.locator(selector).first().evaluate((element) => {
      const style = getComputedStyle(element)
      return `${style.outlineStyle} ${style.outlineWidth}`
    })

  expect(await outline('[data-testid="area-tool-rail"] button[aria-pressed="true"]')).toBe('solid 2px')
  await row.click()
  expect(await outline('[data-testid="area-files"] [role="treeitem"][aria-selected="true"], [data-testid="area-files"] .row--selected')).toBe('solid 2px')
  expect(await outline('[data-testid="area-editor"] .tab--active')).toBe('solid 2px')

  await page.getByRole('separator').first().focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('separator')
  expect(await outline('[role="separator"]:focus')).toBe('solid 2px')

  await row.evaluate((element) => {
    element.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 300, clientY: 300, bubbles: true, cancelable: true }),
    )
  })
  await page.getByRole('menu').getByRole('menuitem').first().focus()
  expect(await outline('[role="menuitem"]:focus')).toBe('solid 2px')
  expect(errors).toEqual([])
})

test('only the page-drawn title bar of a Mac is a drag area (IDE-164)', async ({ endurance }) => {
  const { page, errors } = endurance
  await endurance.openProjects('ide')
  const region = (): Promise<string> =>
    page.locator('.title-bar').evaluate((bar) => getComputedStyle(bar).getPropertyValue('-webkit-app-region'))

  await page.evaluate(() => {
    document.documentElement.dataset.platform = 'darwin'
  })
  expect(await region()).toBe('drag')
  // Elsewhere the title bar of the system moves the window; the strip under it must not swallow clicks.
  await page.evaluate(() => {
    document.documentElement.dataset.platform = 'linux'
  })
  expect(await region()).toBe('none')
  expect(errors).toEqual([])
})
