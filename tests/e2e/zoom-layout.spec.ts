import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './harness'

// The window at 200 % zoom in its smallest size: 960 x 600 px are 480 x 300 CSS px (IDE-175).

async function setView(app: ElectronApplication, page: Page, zoom: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, factor) => {
    const window = BrowserWindow.getAllWindows()[0]
    window?.setContentSize(960, 600)
    window?.webContents.setZoomFactor(factor)
  }, zoom)
  await expect
    .poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight]))
    .toEqual([960 / zoom, 600 / zoom])
}

/**
 * The controls that cannot be reached: not even after the page has scrolled to them. A control is
 * reachable if it lies in the window, and in every box that clips it, once it has been scrolled
 * into view. With `scrolling` off, nothing may be moved: every control has to be in the window as
 * it is (not used where a part of the window scrolls on purpose, like the rail).
 */
function unreachable(page: Page, scrolling: boolean): Promise<string[]> {
  return page.evaluate((scroll) => {
    const controls = document.querySelectorAll<HTMLElement>(
      'button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=separator], .status-bar',
    )
    const lost: string[] = []
    const inside = (box: DOMRect, outer: { left: number; top: number; right: number; bottom: number }): boolean =>
      box.left >= outer.left - 1 &&
      box.top >= outer.top - 1 &&
      box.right <= outer.right + 1 &&
      box.bottom <= outer.bottom + 1
    for (const element of controls) {
      if (element.classList.contains('xterm-helper-textarea')) continue
      let box = element.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (element.closest('[inert], [hidden], dialog:not([open])') !== null) continue
      if (getComputedStyle(element).visibility === 'hidden') continue
      if (scroll) {
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        box = element.getBoundingClientRect()
      }
      let reachable = inside(box, { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight })
      for (let parent = element.parentElement; reachable && parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent)
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          reachable = inside(box, parent.getBoundingClientRect())
        }
      }
      if (!reachable) {
        const name = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30)
        lost.push(
          `${element.tagName.toLowerCase()} "${name}" ${Math.round(box.left)},${Math.round(box.top)}-${Math.round(box.right)},${Math.round(box.bottom)}`,
        )
      }
    }
    return lost
  }, scrolling)
}

test('keeps every control within reach at 200 % zoom in the smallest window', async ({ endurance }) => {
  const { app, page, errors } = endurance
  await endurance.openProjects('alpha', 'beta')
  await expect(page.getByRole('tree').first()).toBeVisible()
  // A name longer than that of the shell on a Mac, as "PowerShell" is on Windows.
  const terminals = page.getByRole('tablist', { name: 'Terminals' }).filter({ visible: true })
  await terminals.getByRole('tab').press('F2')
  await terminals.getByRole('textbox').fill('A terminal with a long name')
  await terminals.getByRole('textbox').press('Enter')
  await expect(terminals.getByRole('tab')).toHaveText('A terminal with a long name')
  await setView(app, page, 2)

  // Both columns open: what does not fit is reached by scrolling.
  expect(await unreachable(page, true)).toEqual([])
  // The rail is short at 300 CSS px: it scrolls, and its last button comes into view.
  const last = page.getByTestId('toggle-git-log')
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()

  // Both columns folded: the row of columns does not scroll, the editor column has all it needs.
  await page.keyboard.press('ControlOrMeta+Shift+E')
  await page.keyboard.press('ControlOrMeta+Shift+J')
  await expect(page.getByTestId('area-files')).toBeHidden()
  await expect(page.getByTestId('area-claude')).toBeHidden()
  const editor = await page.getByTestId('area-editor').boundingBox()
  expect(editor?.width).toBeGreaterThanOrEqual(360)
  const sideways = await page.evaluate(() => {
    const columns = document.querySelector('.columns')
    return columns === null ? null : columns.scrollWidth - columns.clientWidth
  })
  expect(sideways).toBe(0)
  expect(await unreachable(page, true)).toEqual([])
  expect(errors).toEqual([])
})
