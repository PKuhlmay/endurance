import type { Locator, Page } from '@playwright/test'
import { version } from '../../package.json'
import { expect, test } from './harness'

// What the frame of the window says to a screen reader and to the keyboard (IDE-176, IDE-198):
// the tool rail, the project tabs and their panels, the separators, names that were only a tooltip,
// the chart of the memory and where the version of the app is.

const rail = (page: Page): Locator => page.getByTestId('area-tool-rail')
const projectTab = (page: Page, name: string): Locator =>
  page.getByTestId('area-project-tabs').getByRole('tab', { name, exact: true })

test('names the tool rail as a group of buttons, and marks the chosen view as current', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  // Tools, not links to pages: no navigation landmark.
  await expect(rail(page)).toHaveAttribute('role', 'group')
  await expect(rail(page)).toHaveAccessibleName('Werkzeuge')
  await expect(page.getByRole('navigation')).toHaveCount(0)

  // The four views exclude each other: the chosen one is current, none is "pressed".
  const files = rail(page).getByRole('button', { name: 'Dateien', exact: true })
  const search = rail(page).getByRole('button', { name: 'Suche im Projekt', exact: true })
  await expect(files).toHaveAttribute('aria-current', 'true')
  await expect(search).not.toHaveAttribute('aria-current', 'true')
  await expect(files).not.toHaveAttribute('aria-pressed', /.*/)
  await search.click()
  await expect(search).toHaveAttribute('aria-current', 'true')
  await expect(files).not.toHaveAttribute('aria-current', 'true')

  // A button that switches something on and off stays a toggle.
  await expect(page.getByTestId('toggle-left-column')).toHaveAttribute('aria-pressed', 'true')
  expect(errors).toEqual([])
})

test('connects a project tab to the panels of its project, and says its folder', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const [root = ''] = await endurance.openProjects('demo')
  const tab = projectTab(page, 'demo')

  const tabId = await tab.getAttribute('id')
  const controls = ((await tab.getAttribute('aria-controls')) ?? '').split(' ').filter(Boolean)
  expect(controls.length, 'the tab names the panels that it shows').toBeGreaterThanOrEqual(2)
  for (const id of controls) {
    const panel = page.locator(`[id="${id}"]`)
    await expect(panel).toHaveAttribute('role', 'tabpanel')
    await expect(panel).toHaveAttribute('aria-labelledby', tabId ?? '')
  }

  // The folder is more than a tooltip: it is the tab's description.
  await expect(tab).toHaveAccessibleDescription(new RegExp(root.replaceAll('\\', '\\\\')))
  expect(errors).toEqual([])
})

test('gives each separator its size in words', async ({ endurance }) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  const left = page.getByRole('separator', { name: 'Breite der linken Spalte' })
  const text = (await left.getAttribute('aria-valuetext')) ?? ''
  const now = await left.getAttribute('aria-valuenow')
  expect(text).toBe(`${now} Pixel`)

  await left.focus()
  // Narrower: on a small screen the column is as wide as it may be from the start.
  await page.keyboard.press('ArrowLeft')
  await expect
    .poll(async () => ({ now: await left.getAttribute('aria-valuenow'), text: await left.getAttribute('aria-valuetext') }))
    .toEqual({ now: String(Number(now) - 10), text: `${Number(now) - 10} Pixel` })
  expect(errors).toEqual([])
})

test('shows the name of a button in the tooltip when the keyboard reaches it', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  // Hidden from the accessibility tree on purpose: a screen reader has the title already.
  const tooltip = page.getByTestId('focus-tip')
  await expect(tooltip).toHaveCount(0)

  // The mouse shows the title itself; the keyboard needs the page to show it.
  const problems = rail(page).getByRole('button', { name: 'Probleme', exact: true })
  await page.keyboard.press('Shift')
  await problems.focus()
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toHaveText('Probleme')

  // Escape takes it away, and so does moving on.
  await page.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)
  await problems.blur()
  await problems.focus()
  await expect(tooltip).toBeVisible()
  await rail(page).getByRole('button', { name: 'Dateien', exact: true }).focus()
  await expect(tooltip).toHaveText('Dateien')

  // A click does not leave one behind.
  await rail(page).getByRole('button', { name: 'Suche im Projekt', exact: true }).click()
  await expect(tooltip).toHaveCount(0)
  expect(errors).toEqual([])
})

test('closes a project with Delete, not with Backspace', async ({ endurance }) => {
  const { page, errors } = endurance
  await endurance.openProjects('alpha', 'beta')
  const beta = projectTab(page, 'beta')
  await beta.focus()

  await page.keyboard.press('Backspace')
  await expect(page.getByTestId('area-project-tabs').getByRole('tab')).toHaveCount(2)

  await page.keyboard.press('Delete')
  await expect(page.getByTestId('area-project-tabs').getByRole('tab')).toHaveCount(1)
  expect(errors).toEqual([])
})

test('draws the stack of the memory so that it does not rely on colour, and keeps the version out of the bar', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  // The version is not in the status bar all the time ...
  await expect(page.getByTestId('area-status-bar').getByTestId('app-info')).toHaveCount(0)

  const usage = page.getByTestId('area-status-bar').getByTestId('usage')
  await expect(usage).toHaveText(/ MB · | GB · /)
  await usage.click()
  const popover = page.getByTestId('usage-popover')
  // ... but one click away, with the memory of the app.
  await expect(popover.getByTestId('app-info')).toHaveText(`Endurance IDE · Version ${version}`)

  const memory = popover.getByTestId('usage-memory-chart')
  await expect(memory.locator('path.area')).toHaveCount(3, { timeout: 20_000 })
  // Each band has a texture of its own: the second and third are not a flat colour.
  const fills = await memory
    .locator('path.area')
    .evaluateAll((paths) => paths.map((path) => getComputedStyle(path).fill))
  expect(fills[0]).not.toMatch(/^url\(/)
  expect(fills[1]).toMatch(/^url\(/)
  expect(fills[2]).toMatch(/^url\(/)
  expect(fills[1]).not.toBe(fills[2])

  // The legend carries the same textures.
  const swatches = await popover
    .getByRole('list', { name: 'Aufteilung des Speichers' })
    .locator('.swatch')
    .evaluateAll((items) => items.map((item) => getComputedStyle(item).backgroundImage))
  expect(swatches[0]).toBe('none')
  expect(swatches[1]).not.toBe('none')
  expect(swatches[2]).not.toBe('none')
  expect(swatches[1]).not.toBe(swatches[2])
  expect(errors).toEqual([])
})

test('hides a text from the eye without leaving a trace of its box', async ({ endurance }) => {
  const { page, errors } = endurance
  await endurance.openProjects('demo')

  const box = await page.evaluate(() => {
    const element = document.createElement('span')
    element.className = 'visually-hidden'
    document.body.append(element)
    const style = getComputedStyle(element)
    const result = { margin: style.margin, padding: style.padding, border: style.borderTopWidth }
    element.remove()
    return result
  })
  expect(box).toEqual({ margin: '-1px', padding: '0px', border: '0px' })
  expect(errors).toEqual([])
})
