import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clickMenu, expect, launchApp, test, type Endurance } from './harness'

// The font size of the editor is set from the menu "Darstellung", keeps the line at the top and
// the size survives a restart (IDE-175). The terminal is in terminal.spec.ts.

const started: ElectronApplication[] = []
test.afterEach(async () => {
  for (const app of started.splice(0)) await app.close().catch(() => undefined)
})

const stateText = (endurance: Endurance): string => {
  const file = join(endurance.userData, 'state.json')
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

const lines = Array.from({ length: 400 }, (_, index) => `export const value${index} = ${index}`)

test.beforeEach(async ({ endurance }) => {
  writeFileSync(join(endurance.createFolder('demo'), 'long.ts'), `${lines.join('\n')}\n`)
  await endurance.openProjects('demo')
  await endurance.page.getByRole('tree').getByRole('treeitem', { name: 'long.ts', exact: true }).click()
  await expect(endurance.page.getByRole('tab', { name: 'long.ts' })).toBeVisible()
  await expect(endurance.page.locator('.cm-content')).toBeVisible()
})

/** The size of the code, and the height of a line, as the editor draws them. */
const metrics = (page: Page): Promise<{ font: number; line: number }> =>
  page.evaluate(() => {
    const content = document.querySelector('.cm-content') as HTMLElement
    const line = document.querySelector('.cm-line') as HTMLElement
    return {
      font: Number.parseFloat(getComputedStyle(content).fontSize),
      line: line.getBoundingClientRect().height,
    }
  })

/** The text of the first line that is visible at the top of the editor. */
const topLine = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const scroller = document.querySelector('.cm-scroller') as HTMLElement
    const top = scroller.getBoundingClientRect().top
    const line = [...document.querySelectorAll('.cm-line')].find(
      (each) => each.getBoundingClientRect().bottom > top + 1,
    )
    return Number(/value(\d+)/.exec(line?.textContent ?? '')?.[1] ?? -1)
  })

test('makes the editor font larger, smaller and the default again, and keeps the line at the top', async ({
  endurance,
}) => {
  const { page, app, errors } = endurance
  expect(await metrics(page)).toMatchObject({ font: 13, line: 21 })
  // Again until it holds: on a slow computer the editor is still being laid out, too low to scroll.
  await expect(async () => {
    await page.locator('.cm-scroller').evaluate((scroller) => {
      scroller.scrollTop = 21 * 150
    })
    await expect.poll(() => topLine(page), { timeout: 1000 }).toBeGreaterThanOrEqual(149)
  }).toPass({ timeout: 15_000 })
  const start = await topLine(page)
  await page.locator('.cm-content').click()

  // Three steps in a row, faster than the editor settles: the line must not drift.
  await clickMenu(app, 'shortcut-fontLarger')
  await clickMenu(app, 'shortcut-fontLarger')
  await clickMenu(app, 'shortcut-fontLarger')

  await expect.poll(() => metrics(page)).toMatchObject({ font: 16 })
  const larger = await metrics(page)
  expect(larger.line).toBeGreaterThan(21)
  await expect.poll(async () => Math.abs((await topLine(page)) - start)).toBeLessThanOrEqual(1)

  await clickMenu(app, 'shortcut-fontSmaller')
  await expect.poll(() => metrics(page)).toMatchObject({ font: 15 })
  await clickMenu(app, 'shortcut-fontReset')
  await expect.poll(() => metrics(page)).toMatchObject({ font: 13, line: 21 })
  await expect.poll(async () => Math.abs((await topLine(page)) - start)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})

test('stops at the limits, and keeps the size across a restart', async ({ endurance }) => {
  const { page, app } = endurance
  for (let step = 0; step < 25; step++) await clickMenu(app, 'shortcut-fontLarger')
  await expect.poll(() => metrics(page)).toMatchObject({ font: 32 })
  await expect.poll(() => stateText(endurance)).toContain('"editor": 32')
  for (let step = 0; step < 8; step++) await clickMenu(app, 'shortcut-fontSmaller')
  await expect.poll(() => metrics(page)).toMatchObject({ font: 24 })
  await expect.poll(() => stateText(endurance)).toContain('"editor": 24')
  expect(JSON.parse(stateText(endurance)).fonts).toEqual({ editor: 24, terminal: 13 })
  await app.close()

  const second = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  started.push(second.app)
  await expect(second.page.getByRole('tab', { name: 'demo', exact: true })).toBeVisible()
  await second.page.getByRole('tree').getByRole('treeitem', { name: 'long.ts', exact: true }).click()
  await expect.poll(() => metrics(second.page)).toMatchObject({ font: 24 })
})

test('reads a state file with a font size out of the limits as if it had none', async ({
  endurance,
}) => {
  const { app } = endurance
  await app.close()
  const file = join(endurance.userData, 'state.json')
  const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  writeFileSync(file, JSON.stringify({ ...saved, fonts: { editor: 400, terminal: -2 } }))

  const second = await launchApp(endurance.userData, join(endurance.tempDir, 'zsh'))
  started.push(second.app)
  await expect(second.page.getByRole('tab', { name: 'demo', exact: true })).toBeVisible()
  await second.page.getByRole('tree').getByRole('treeitem', { name: 'long.ts', exact: true }).click()
  await expect.poll(() => metrics(second.page)).toMatchObject({ font: 13 })
})
