// The status of a project as an icon on its tab, also on parked tabs and when room runs out
// (IDE-127). The fake claude reports; no real one runs.
import type { Locator, Page } from '@playwright/test'
import {
  anotherSession,
  expect,
  openSession,
  pane,
  test,
  type Claudes,
} from './claude-fixtures'
import { answersTo, fakeDoes, type FakeStart, type FakeStep } from './fake-claude'
import { answerQuestions, keep } from './harness'

const report = (state: string): FakeStep => ({ report: state })
const working = report('state=working:app=claude-code')
const blocked = report('state=blocked:app=claude-code:kind=permission')

/** Has claude report, once the terminal has answered its two questions. */
async function says(claudes: Claudes, { pid }: FakeStart, ...steps: FakeStep[]): Promise<void> {
  await expect.poll(() => answersTo(claudes.tempDir, pid).length).toBe(2)
  await fakeDoes(claudes.tempDir, pid, ...steps)
}

/** A project tab of either group. */
const tabOf = (page: Page, name: string): Locator =>
  page.getByTestId('area-project-tabs').getByRole('tab', { name, exact: true })
const pill = (page: Page, project: string): Locator =>
  tabOf(page, project).locator('[data-indicator]')

/**
 * Opens a project with one session that reports `step`; the project is in front afterwards.
 * `count` is how many sessions have started in the test so far, this one included.
 */
async function projectWith(
  claudes: Claudes,
  name: string,
  step: FakeStep,
  count: number,
): Promise<void> {
  const { page } = claudes
  await claudes.openProjects(name)
  await tabOf(page, name).click()
  await pane(page).getByRole('button', { name: 'Sitzung starten' }).click()
  const start = (await claudes.started(count)).at(-1)
  if (!start) throw new Error('no claude')
  await says(claudes, start, step)
}

async function park(page: Page, name: string): Promise<void> {
  await tabOf(page, name).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Parken' }).click()
}

test('counts waiting sessions, keeps the pill color when parked, stops the arc on request', async ({
  claudes,
}) => {
  const { page, errors } = claudes
  const [, one] = await openSession(claudes, 'kassenbuch')
  const two = await anotherSession(claudes, 2)
  await says(claudes, one, blocked)
  await says(claudes, two, blocked)
  await claudes.openProjects('wetterstation')
  await tabOf(page, 'wetterstation').click()
  await pane(page).getByRole('button', { name: 'Sitzung starten' }).click()
  const three = (await claudes.started(3)).at(-1) as FakeStart
  await says(claudes, three, working)

  // Two sessions wait: the number is on the pill, the words are the tooltip and the description.
  await expect(pill(page, 'kassenbuch').locator('.count')).toHaveText('2')
  await expect(pill(page, 'kassenbuch')).toHaveAttribute('title', '2 Sitzungen warten auf dich')
  // The folder of the project ends the description.
  await expect(tabOf(page, 'kassenbuch')).toHaveAccessibleDescription(
    /^2 Sitzungen warten auf dich (Entf|⌦) schließt das Projekt\. .*kassenbuch$/,
  )
  await expect(pill(page, 'wetterstation').locator('.count')).toHaveCount(0)
  await expect(pill(page, 'wetterstation')).toHaveAttribute('title', 'Claude arbeitet')

  // Parked, and not in front: the name is quiet and the pill keeps its full color.
  await park(page, 'kassenbuch')
  await expect(page.getByRole('tablist', { name: 'Geparkte Projekte' })).toBeVisible()
  const name = tabOf(page, 'kassenbuch').locator('.name')
  await expect(name).toHaveCSS('font-weight', '400')
  await expect(pill(page, 'kassenbuch')).toHaveCSS('background-color', 'rgb(254, 243, 199)')
  await expect(pill(page, 'kassenbuch')).toHaveCSS('color', 'rgb(146, 64, 14)')
  await expect(pill(page, 'kassenbuch')).toHaveCSS('opacity', '1')
  await expect(tabOf(page, 'kassenbuch')).toHaveAccessibleDescription(
    /^2 Sitzungen warten auf dich geparkt (Entf|⌦) schließt das Projekt\. .*kassenbuch$/,
  )

  // The arc turns, unless the user asked for less motion.
  const arc = pill(page, 'wetterstation').locator('svg')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(arc).not.toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(arc).toHaveCSS('animation-name', 'none')
  expect(errors).toEqual([])
})

test('focuses a tab again that stays open after the menu asked to close it', async ({
  claudes,
}) => {
  const { page, app, errors } = claudes
  await openSession(claudes, 'kassenbuch')
  await claudes.openProjects('wetterstation')
  await tabOf(page, 'kassenbuch').click()

  // A running session makes the main process ask; the user keeps the project.
  await answerQuestions(app, keep)
  await tabOf(page, 'kassenbuch').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Schließen' }).click()

  await expect(tabOf(page, 'kassenbuch')).toHaveCount(1)
  await expect(tabOf(page, 'kassenbuch')).toBeFocused()
  expect(errors).toEqual([])
})

test('keeps the active tab and the search field in view with many parked tabs', async ({
  claudes,
}) => {
  const { page, app, errors } = claudes
  const parkedNames = ['geparkt-a', 'geparkt-b', 'geparkt-c', 'geparkt-d']
  await projectWith(claudes, 'aktiv-eins', blocked, 1)
  for (const [index, name] of parkedNames.entries()) {
    await projectWith(claudes, name, name === 'geparkt-c' ? working : blocked, index + 2)
    await park(page, name)
  }
  await projectWith(claudes, 'aktiv-zwei', working, parkedNames.length + 2)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(960, 600))
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(960)

  const area = page.getByTestId('area-project-tabs')
  const parked = page.getByTestId('parked-projects')
  const search = page.getByRole('button', { name: /Datei suchen/ })
  await expect(tabOf(page, 'aktiv-zwei')).toHaveAttribute('aria-selected', 'true')
  await expect(tabOf(page, 'aktiv-zwei')).toBeInViewport({ ratio: 1 })
  await expect(search).toBeInViewport({ ratio: 1 })
  const areaBox = (await area.boundingBox()) ?? { x: 0, width: 0 }
  const parkedBox = (await parked.boundingBox()) ?? { x: 0, width: 0 }
  const searchBox = (await search.boundingBox()) ?? { x: 0, width: 0 }
  const activeGroup = page.getByRole('tablist', { name: 'Offene Projekte' })
  const activeBox = (await activeGroup.boundingBox()) ?? { x: 0, width: 0 }
  // The parked tabs take at most half of the room and scroll beyond that.
  expect(parkedBox.width).toBeLessThanOrEqual(areaBox.width / 2 + 1)
  expect(await parked.evaluate((group) => group.scrollWidth > group.clientWidth)).toBe(true)
  // The active tabs keep room for a tab.
  expect(activeBox.width).toBeGreaterThanOrEqual(120)
  // Nothing runs over the room for moving the window, or over the search field.
  expect(areaBox.x + areaBox.width).toBeLessThanOrEqual(searchBox.x - 40)
  expect(parkedBox.x + parkedBox.width).toBeLessThanOrEqual(areaBox.x + areaBox.width)
  expect(activeBox.x + activeBox.width).toBeLessThanOrEqual(parkedBox.x)

  // A parked tab that comes to the front, without a click on it, is scrolled into view.
  await page.getByTestId('claude-summary').getByRole('button').click()
  await page
    .getByTestId('sessions-window')
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'geparkt-d' }) })
    .getByTestId('session-entry')
    .click()
  await expect(tabOf(page, 'geparkt-d')).toHaveAttribute('aria-selected', 'true')
  await expect(tabOf(page, 'geparkt-d')).toBeInViewport({ ratio: 1 })
  expect(errors).toEqual([])
})
