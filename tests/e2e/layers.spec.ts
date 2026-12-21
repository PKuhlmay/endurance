import type { Locator, Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness'

/*
 * The layers of the window (IDE-160): a context menu lies over a pinned window, and exactly one
 * of its entries is highlighted.
 */

const tree = (page: Page): Locator => page.getByTestId('area-files').getByRole('tree')
const menu = (page: Page): Locator => page.getByRole('menu')
const entries = (page: Page): Locator => menu(page).getByRole('menuitem')

/** Opens the menu of a row of the file tree at a point of the window, over whatever lies there. */
async function openMenuAt(page: Page, row: Locator, x: number, y: number): Promise<void> {
  await row.evaluate(
    (element, [clientX, clientY]) => {
      element.dispatchEvent(
        new MouseEvent('contextmenu', { clientX, clientY, bubbles: true, cancelable: true }),
      )
    },
    [x, y] as const,
  )
  await expect(menu(page)).toBeVisible()
}

test('a context menu lies over a pinned window and can be used', async ({ endurance }) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('ide')
  writeFileSync(join(root, 'notes.txt'), 'first line\n')
  const row = tree(page).getByRole('treeitem', { name: 'notes.txt' })
  await expect(row).toBeVisible()

  await page.getByTestId('area-tool-rail').getByRole('button', { name: 'Jira', exact: true }).click()
  const window = page.getByTestId('jira-window')
  await expect(window).toBeVisible()
  await window.getByRole('button', { name: 'Anheften', exact: true }).click()
  await expect(window.getByRole('button', { name: 'Anheften', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  // The menu opens in the middle of the window.
  const box = (await window.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }
  await openMenuAt(page, row, box.x + box.width / 2 - 100, box.y + 80)

  // What lies under the middle of the menu is the menu, not the window beneath it.
  const covered = await menu(page).evaluate((element) => {
    const at = element.getBoundingClientRect()
    const hit = document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)
    return hit !== null && element.contains(hit)
  })
  expect(covered).toBe(true)

  // And it works: a click on an entry reaches the entry.
  await entries(page).filter({ hasText: 'Umbenennen' }).click()
  await expect(menu(page)).toHaveCount(0)
  await expect(tree(page).getByRole('textbox')).toBeVisible()
  expect(errors).toEqual([])
})

test('exactly one entry of a menu is highlighted, and a long menu scrolls', async ({
  endurance,
}) => {
  const { page, app, errors } = endurance
  const [root = ''] = await endurance.openProjects('ide')
  writeFileSync(join(root, 'notes.txt'), 'first line\n')
  const row = tree(page).getByRole('treeitem', { name: 'notes.txt' })
  await expect(row).toBeVisible()
  const box = (await row.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }
  await openMenuAt(page, row, box.x + 20, box.y + 10)

  // The first entry has the focus. With the pointer on another one, only that one is highlighted.
  const highlighted = (): Promise<number> =>
    entries(page).evaluateAll(
      (buttons) =>
        buttons.filter((button) => {
          const { backgroundColor } = getComputedStyle(button)
          return backgroundColor !== 'rgba(0, 0, 0, 0)' && backgroundColor !== 'transparent'
        }).length,
    )
  await entries(page).nth(3).hover()
  await expect(entries(page).nth(3)).toBeFocused()
  expect(await highlighted()).toBe(1)
  await page.keyboard.press('ArrowDown')
  expect(await highlighted()).toBe(1)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)

  // In a low window the menu stays inside it and scrolls.
  await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    window?.setMinimumSize(300, 100)
    window?.setContentSize(1000, 230)
  })
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThan(260)
  // Again if need be: a window manager can resize in steps, and a menu closes with each of them.
  await expect(async () => {
    await openMenuAt(page, row, 60, 60)
    const fit = await menu(page).evaluate(
      (element) => {
        const at = element.getBoundingClientRect()
        return {
          inside: at.top >= 0 && at.bottom <= window.innerHeight,
          scrolls: element.scrollHeight > element.clientHeight,
        }
      },
      undefined,
      { timeout: 2000 },
    )
    expect(fit).toEqual({ inside: true, scrolls: true })
  }).toPass({ timeout: 20_000 })
  expect(errors).toEqual([])
})

test('the focused editor and the focused terminal are framed (IDE-174)', async ({ endurance }) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('ide')
  writeFileSync(join(root, 'notes.txt'), 'first line\n')
  await tree(page).getByRole('treeitem', { name: 'notes.txt' }).dblclick()
  const editor = page.getByTestId('area-editor').locator('.cm-editor')
  await expect(editor).toBeVisible()
  const frame = (locator: Locator): Promise<string> =>
    locator.evaluate((element) => getComputedStyle(element, '::after').borderTopWidth)

  await editor.locator('.cm-content').click()
  await expect(editor).toHaveClass(/cm-focused/)
  expect(await frame(editor)).toBe('2px')

  const terminal = page.getByTestId('area-terminal').locator('.terminal-view').filter({ visible: true })
  await expect(terminal.locator('.xterm')).toBeVisible()
  await terminal.locator('.xterm').click()
  await expect(terminal.locator('textarea')).toBeFocused()
  expect(await frame(terminal)).toBe('2px')
  await expect(editor).not.toHaveClass(/cm-focused/)
  expect(errors).toEqual([])
})
