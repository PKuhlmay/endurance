// Moving, parking and dragging the project tabs in the title bar (IDE-127).
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, launchApp, test, type Endurance } from './harness'
import { onMac } from './platform'

const activeGroup = (page: Page): Locator => page.getByRole('tablist', { name: 'Offene Projekte' })
const parkedGroup = (page: Page): Locator =>
  page.getByRole('tablist', { name: 'Geparkte Projekte' })
const bar = (page: Page): Locator => page.getByTestId('area-project-tabs')
const tab = (page: Page, name: string): Locator =>
  bar(page).getByRole('tab', { name, exact: true })
const marker = (page: Page): Locator => page.getByTestId('drop-marker')
const search = (page: Page): Locator => page.getByRole('button', { name: /Datei suchen/ })
const selected = (page: Page): Locator => bar(page).getByRole('tab', { selected: true })

async function expectGroups(page: Page, active: string[], parked: string[]): Promise<void> {
  await expect(activeGroup(page).getByRole('tab')).toHaveText(active)
  if (parked.length === 0) await expect(parkedGroup(page)).toHaveCount(0)
  else await expect(parkedGroup(page).getByRole('tab')).toHaveText(parked)
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const boxOf = async (locator: Locator): Promise<Box> => {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`not shown: ${String(locator)}`)
  return box
}

/**
 * Presses on a tab and moves the pointer past the threshold, with the button held. The place
 * to go to is measured after this: what is shown can change as soon as a drag runs.
 */
async function lift(page: Page, name: string): Promise<void> {
  const box = await boxOf(tab(page, name))
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 6, y, { steps: 3 })
  await expect(marker(page)).toBeVisible()
}

const dragTo = (page: Page, x: number, y: number): Promise<void> =>
  page.mouse.move(x, y, { steps: 12 })

/** The point three quarters into a tab: past its middle, so a dragged tab lands behind it. */
async function behind(page: Page, name: string): Promise<{ x: number; y: number }> {
  const box = await boxOf(tab(page, name))
  return { x: box.x + box.width * 0.75, y: box.y + box.height / 2 }
}

/** The colors that the app's tokens have in this run, as the browser writes them. */
const colorOf = (page: Page, token: string): Promise<string> =>
  page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)

test('moves a tab by dragging it, and a plain click only activates', async ({ endurance }) => {
  const { page, errors, openProjects } = endurance
  await openProjects('alpha', 'beta', 'gamma')
  await expectGroups(page, ['alpha', 'beta', 'gamma'], [])
  await tab(page, 'beta').click()
  await expect(selected(page)).toHaveText('beta')

  // A click is no drag: nothing moves, the tab is activated.
  await tab(page, 'gamma').click()
  await expect(selected(page)).toHaveText('gamma')
  await expectGroups(page, ['alpha', 'beta', 'gamma'], [])

  // Dragging alpha behind beta shows the line, and drops it there. The active tab stays.
  await lift(page, 'alpha')
  const target = await behind(page, 'beta')
  await dragTo(page, target.x, target.y)
  await expect(marker(page)).toBeVisible()
  await page.mouse.up()
  await expect(marker(page)).toHaveCount(0)
  await expectGroups(page, ['beta', 'alpha', 'gamma'], [])
  await expect(selected(page)).toHaveText('gamma')

  // Moving the pointer a little, below the threshold, is still a click.
  const box = await boxOf(tab(page, 'beta'))
  await page.mouse.move(box.x + 20, box.y + 18)
  await page.mouse.down()
  await page.mouse.move(box.x + 22, box.y + 19)
  await page.mouse.up()
  await expect(selected(page)).toHaveText('beta')
  await expectGroups(page, ['beta', 'alpha', 'gamma'], [])
  expect(errors).toEqual([])
})

test('lets go of a drag with Escape: nothing moves and the tab in front stays in front', async ({
  endurance,
}) => {
  const { page, errors, openProjects } = endurance
  await openProjects('alpha', 'beta', 'gamma')
  await tab(page, 'alpha').click()
  await expect(selected(page)).toHaveText('alpha')

  await lift(page, 'beta')
  const end = await behind(page, 'gamma')
  await dragTo(page, end.x, end.y)
  await page.keyboard.press('Escape')
  await expect(marker(page)).toHaveCount(0)
  // The release must not click the tab that was held.
  await page.mouse.up()
  await expect(selected(page)).toHaveText('alpha')
  await expectGroups(page, ['alpha', 'beta', 'gamma'], [])

  // The next click works as ever.
  await tab(page, 'gamma').click()
  await expect(selected(page)).toHaveText('gamma')
  expect(errors).toEqual([])
})

test('ends a drag whose release was never seen, and leaves Escape alone before one runs', async ({
  endurance,
}) => {
  const { page, errors, openProjects } = endurance
  await openProjects('alpha', 'beta')
  await tab(page, 'alpha').click()
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(globalThis, { escapesSeen: seen })
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') seen.push('escape')
    })
  })
  const escapes = (): Promise<number> =>
    page.evaluate(() => (globalThis as unknown as { escapesSeen: string[] }).escapesSeen.length)

  // A press that is no drag yet leaves Escape to whoever asked for it.
  const box = await boxOf(tab(page, 'beta'))
  await page.mouse.move(box.x + 20, box.y + 18)
  await page.mouse.down()
  await page.keyboard.press('Escape')
  expect(await escapes()).toBe(1)
  await page.mouse.move(box.x + 40, box.y + 18, { steps: 4 })
  await expect(marker(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(marker(page)).toHaveCount(0)
  expect(await escapes()).toBe(1)
  await page.mouse.up()

  // The button is let go where the page cannot see it: the next move says that no button is down.
  await lift(page, 'beta')
  await page.evaluate(() => {
    const move = new PointerEvent('pointermove', { buttons: 0, clientX: 300, clientY: 20 })
    window.dispatchEvent(move)
  })
  await expect(marker(page)).toHaveCount(0)
  await page.mouse.up()

  // The window loses the focus in the middle of a drag.
  await lift(page, 'beta')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(marker(page)).toHaveCount(0)
  await page.mouse.up()
  await expectGroups(page, ['alpha', 'beta'], [])
  expect(errors).toEqual([])
})

test('parks a tab by dragging it to the right, and takes it back by dragging it left', async ({
  endurance,
}) => {
  const { page, errors, openProjects } = endurance
  await openProjects('alpha', 'beta', 'gamma')
  await tab(page, 'alpha').click()
  const titleBar = page.getByTestId('area-title-bar')
  // Only on a Mac does the page draw the title bar that moves the window (IDE-164).
  const handle = onMac ? 'drag' : 'none'
  await expect(titleBar).toHaveCSS('-webkit-app-region', handle)

  await lift(page, 'beta')
  // While a tab is held, the title bar must not move the window: it would take the pointer.
  await expect(titleBar).toHaveCSS('-webkit-app-region', 'no-drag')
  const zone = await boxOf(page.getByTestId('parked-projects'))
  await dragTo(page, zone.x + zone.width / 2, zone.y + zone.height / 2)
  await expect(page.getByTestId('parked-projects')).toHaveClass(/parked--target/)
  await expect(marker(page)).toBeVisible()
  await page.mouse.up()
  await expect(titleBar).toHaveCSS('-webkit-app-region', handle)

  await expectGroups(page, ['alpha', 'gamma'], ['beta'])
  // Parking is display only: the active project stays, and so does everything open.
  await expect(selected(page)).toHaveText('alpha')
  await expect(tab(page, 'beta')).toHaveAccessibleDescription(/geparkt/)
  // The parked tabs are at the right end of the tab area, the active ones at the left.
  const parked = await boxOf(tab(page, 'beta').locator('..'))
  const first = await boxOf(tab(page, 'alpha'))
  const area = await boxOf(bar(page))
  // Only the button to the start screen is further right.
  expect(parked.x + parked.width).toBeGreaterThan(area.x + area.width - 48)
  expect(first.x).toBeLessThan(200)

  // A parked tab that is not in front is greyed out by its color; the one in front is not.
  const name = (project: string): Locator => tab(page, project).locator('.name')
  const muted = await colorOf(page, '--color-text-muted')
  const text = await colorOf(page, '--color-text')
  await expect(name('beta')).toHaveCSS('color', muted)
  await expect(name('beta')).toHaveCSS('font-weight', '400')
  await expect(name('beta')).toHaveCSS('opacity', '1')
  await expect(name('alpha')).toHaveCSS('font-weight', '600')
  await tab(page, 'beta').click()
  await expect(selected(page)).toHaveText('beta')
  await expect(name('beta')).toHaveCSS('color', text)
  await expect(name('beta')).toHaveCSS('font-weight', '600')
  await expectGroups(page, ['alpha', 'gamma'], ['beta'])

  // A parked tab is dragged back in front of gamma.
  await lift(page, 'beta')
  const gamma = await boxOf(tab(page, 'gamma'))
  await dragTo(page, gamma.x + 10, gamma.y + 18)
  await page.mouse.up()
  await expectGroups(page, ['alpha', 'beta', 'gamma'], [])
  await expect(selected(page)).toHaveText('beta')
  expect(errors).toEqual([])
})

test('parks a tab that is let go of right of the parked tabs, over the free room', async ({
  endurance,
}) => {
  const { page, errors, openProjects } = endurance
  await openProjects('alpha', 'beta', 'gamma', 'delta')
  await tab(page, 'alpha').click()
  await tab(page, 'delta').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Parken' }).click()
  await expectGroups(page, ['alpha', 'beta', 'gamma'], ['delta'])

  // Between the parked tabs and the search field is the free room of the title bar.
  await lift(page, 'beta')
  const field = await boxOf(search(page))
  await dragTo(page, field.x - 20, field.y + field.height / 2)
  await expect(page.getByTestId('parked-projects')).toHaveClass(/parked--target/)
  await page.mouse.up()

  await expectGroups(page, ['alpha', 'gamma'], ['delta', 'beta'])
  await expect(selected(page)).toHaveText('alpha')
  expect(errors).toEqual([])
})

test('has a context menu, also by keyboard, and the keys cross both groups', async ({
  endurance,
}) => {
  const { page, errors, openProjects } = endurance
  await openProjects('alpha', 'beta', 'gamma')
  await tab(page, 'alpha').click()

  // Right click, then "Parken".
  await tab(page, 'beta').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Aktionen für beta' })
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Nach links verschieben',
    'Nach rechts verschieben',
    // "Parken" says what it does, under its name (IDE-196).
    /^Parken\s*Schiebt das Projekt an den rechten Rand der Leiste\./,
    'Schließen',
  ])
  await expect(menu.getByRole('menuitem', { name: 'Parken' })).toHaveAccessibleDescription(
    /Es bleibt offen und läuft weiter/,
  )
  await menu.getByRole('menuitem', { name: 'Parken' }).click()
  await expectGroups(page, ['alpha', 'gamma'], ['beta'])
  await expect(tab(page, 'beta')).toBeFocused()
  await expect(selected(page)).toHaveText('alpha')

  // At the edge of its own group a move is greyed out, with the reason; the parked group counts
  // alone.
  await tab(page, 'beta').click({ button: 'right' })
  const left = menu.getByRole('menuitem', { name: 'Nach links verschieben' })
  await expect(left).toBeDisabled()
  await expect(left).toHaveAttribute('title', 'Schon am Rand der Gruppe')
  await expect(menu.getByRole('menuitem', { name: 'Nach rechts verschieben' })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: 'Wieder aufnehmen' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  // The tab was focused before the click; the focus goes back to it.
  await expect(tab(page, 'beta')).toBeFocused()

  // A menu that a click opened gives the focus back to where it was, not to the tab.
  await tab(page, 'gamma').click()
  await expect(tab(page, 'gamma')).toBeFocused()
  await tab(page, 'alpha').click({ button: 'right' })
  await expect(page.getByRole('menu', { name: 'Aktionen für alpha' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tab(page, 'gamma')).toBeFocused()

  // The arrows go on across the groups in the order shown: alpha, gamma, then the parked beta.
  await tab(page, 'gamma').press('ArrowRight')
  await expect(selected(page)).toHaveText('beta')
  await expect(tab(page, 'beta')).toBeFocused()
  await tab(page, 'beta').press('ArrowRight')
  await expect(selected(page)).toHaveText('alpha')
  await tab(page, 'alpha').press('End')
  await expect(selected(page)).toHaveText('beta')
  await tab(page, 'beta').press('Home')
  await expect(selected(page)).toHaveText('alpha')

  // The menu key, on a tab in the active group: move right, the focus stays on the tab.
  await tab(page, 'alpha').press('Shift+F10')
  await expect(page.getByRole('menu', { name: 'Aktionen für alpha' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Nach links verschieben' })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Nach rechts verschieben' }).click()
  await expectGroups(page, ['gamma', 'alpha'], ['beta'])
  await expect(tab(page, 'alpha')).toBeFocused()

  // Opened by the keyboard, Escape leads back to the tab.
  await tab(page, 'gamma').press('ContextMenu')
  await page.keyboard.press('Escape')
  await expect(tab(page, 'gamma')).toBeFocused()

  // "Wieder aufnehmen" puts a parked tab at the end of the active group.
  await tab(page, 'beta').press('ContextMenu')
  await page.getByRole('menuitem', { name: 'Wieder aufnehmen' }).click()
  await expectGroups(page, ['gamma', 'alpha', 'beta'], [])
  await expect(tab(page, 'beta')).toBeFocused()
  expect(errors).toEqual([])
})

test('keeps the project views where they are when the tabs are moved or parked (IDE-144)', async ({
  endurance,
}) => {
  const { page, errors, openProjects } = endurance
  const roots = await openProjects('alpha', 'beta')
  for (const root of roots) {
    for (let index = 0; index < 200; index += 1) {
      writeFileSync(join(root, `file-${String(index).padStart(3, '0')}.txt`), 'x\n')
    }
  }
  const shownTree = page
    .locator('.project-view:not(.project-view--hidden)')
    .getByRole('tree')
    .first()

  // Brings a project to the front and scrolls the file tree in it.
  const scrollIn = async (name: string): Promise<void> => {
    await tab(page, name).click()
    // The tree draws only the rows in sight (IDE-177): row 40 is there once it has scrolled, which
    // it can only do when the new files are listed.
    await expect(async () => {
      await page.evaluate(() => {
        let node: Element | null = document.querySelector(
          '.project-view:not(.project-view--hidden) [role=tree]',
        )
        while (node && node.scrollHeight <= node.clientHeight) node = node.parentElement
        if (node) node.scrollTop = 900
      })
      await expect(
        shownTree.getByRole('treeitem', { name: 'file-040.txt', exact: true }),
      ).toBeAttached({ timeout: 500 })
    }).toPass({ timeout: 15_000 })
  }
  // The views of the first area in the DOM order, each with the largest scroll offset inside.
  const views = (): Promise<string[]> =>
    page.evaluate(() =>
      [...(document.querySelector('.project-views')?.children ?? [])].map((view) => {
        let top = 0
        for (const node of view.querySelectorAll('*')) top = Math.max(top, node.scrollTop)
        return `${(view as HTMLElement).dataset.projectId ?? '?'}:${top > 0 ? 'scrolled' : 'top'}`
      }),
    )

  await scrollIn('beta')
  await scrollIn('alpha')
  const before = await views()
  expect(before).toHaveLength(2)
  expect(before.every((view) => view.endsWith(':scrolled'))).toBe(true)

  await tab(page, 'alpha').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Nach rechts verschieben' }).click()
  await expectGroups(page, ['beta', 'alpha'], [])
  expect(await views()).toEqual(before)

  await tab(page, 'alpha').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Parken' }).click()
  await expectGroups(page, ['beta'], ['alpha'])
  await tab(page, 'alpha').click()
  expect(await views()).toEqual(before)

  await tab(page, 'alpha').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Wieder aufnehmen' }).click()
  await expectGroups(page, ['beta', 'alpha'], [])
  expect(await views()).toEqual(before)
  expect(errors).toEqual([])
})

/** The runs after the first one, on the same data folder. */
const started: ElectronApplication[] = []
test.afterEach(async () => {
  for (const app of started.splice(0)) await app.close().catch(() => undefined)
})

async function restart(endurance: Endurance): Promise<{ app: ElectronApplication; page: Page }> {
  await endurance.app.close()
  const run = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  started.push(run.app)
  return run
}

test('keeps the order and the parked tabs across a restart', async ({ endurance }) => {
  const { page, openProjects } = endurance
  await openProjects('alpha', 'beta', 'gamma', 'delta')
  await tab(page, 'gamma').click()

  // gamma first, delta parked and beta parked behind it, alpha as the last active one.
  await lift(page, 'gamma')
  const first = await boxOf(tab(page, 'alpha'))
  await dragTo(page, first.x + 4, first.y + 18)
  await page.mouse.up()
  await expectGroups(page, ['gamma', 'alpha', 'beta', 'delta'], [])
  await tab(page, 'delta').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Parken' }).click()
  await tab(page, 'beta').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Parken' }).click()
  await expectGroups(page, ['gamma', 'alpha'], ['delta', 'beta'])
  await tab(page, 'delta').click()

  const next = await restart(endurance)

  await expectGroups(next.page, ['gamma', 'alpha'], ['delta', 'beta'])
  await expect(selected(next.page)).toHaveText('delta')
  await expect(tab(next.page, 'beta')).toHaveAccessibleDescription(/geparkt/)
})
