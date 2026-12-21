// What the user sees of the status of the sessions: the mark on a session tab, the word on a
// project tab and the count in the status bar. The fake claude reports, no real one runs.
import type { Locator, Page } from '@playwright/test'
import {
  anotherSession,
  expect,
  input,
  openSession,
  pane,
  projectTab,
  tab,
  test,
  type Claudes,
} from './claude-fixtures'
import { answersTo, fakeDoes, type FakeStart, type FakeStep } from './fake-claude'
import { answerQuestions, proceed } from './harness'

const report = (state: string): FakeStep => ({ report: state })
const idle = report('state=idle:app=claude-code')
const working = report('state=working:app=claude-code')
const done = report('state=done:app=claude-code')
const failed = report('state=error:app=claude-code')
const blocked = report('state=blocked:app=claude-code:kind=permission')

/** Has claude report, once the terminal has answered its two questions. */
async function says(claudes: Claudes, { pid }: FakeStart, ...steps: FakeStep[]): Promise<void> {
  await expect.poll(() => answersTo(claudes.tempDir, pid).length).toBe(2)
  await fakeDoes(claudes.tempDir, pid, ...steps)
}

const summary = (page: Page): Locator =>
  page.getByTestId('area-status-bar').getByTestId('claude-summary')
const mark = (session: Locator): Locator => session.locator('[data-mark]')
/** The word on a project tab. The tab itself keeps the name of the project as its own. */
const pill = (page: Page, project: string): Locator =>
  projectTab(page, project).locator('[data-indicator]')

async function expectPill(
  page: Page,
  project: string,
  indicator: 'working' | 'waiting' | 'done' | 'error' | null,
): Promise<void> {
  const text = {
    working: 'Claude arbeitet',
    waiting: 'wartet auf dich',
    done: 'Claude ist fertig',
    error: 'Claude meldet einen Fehler',
  }
  // The key, then the folder of the project, which ends the description.
  const keys = '(?:Entf|⌦) schließt das Projekt\\. .*'
  if (indicator === null) {
    await expect(pill(page, project)).toHaveCount(0)
    await expect(projectTab(page, project)).toHaveAccessibleDescription(new RegExp(`^${keys}$`))
    return
  }
  await expect(pill(page, project)).toBeVisible()
  await expect(pill(page, project)).toHaveText(text[indicator])
  await expect(pill(page, project)).toHaveAttribute('data-indicator', indicator)
  await expect(projectTab(page, project)).toHaveAccessibleDescription(
    new RegExp(`^${text[indicator]} ${keys}$`),
  )
}

/** Whether the whole word and name of a project tab can be read, inside of the tab. */
const readable = (page: Page, project: string): Promise<boolean> =>
  projectTab(page, project).evaluate((button) => {
    const outer = button.getBoundingClientRect()
    return [...button.children].every((child) => {
      const box = child.getBoundingClientRect()
      return (
        box.width > 0 &&
        box.left >= outer.left &&
        box.right <= outer.right &&
        child.scrollWidth <= child.clientWidth
      )
    })
  })

test('with two sessions in each of two projects, shows which waits without a click', async ({
  claudes,
}) => {
  const { app, page, errors } = claudes
  const [, one] = await openSession(claudes, 'kassenbuch')
  const two = await anotherSession(claudes, 2)
  await claudes.openProjects('wetterstation')
  await projectTab(page, 'wetterstation').click()
  await pane(page).getByRole('button', { name: 'Sitzung starten' }).click()
  const three = (await claudes.started(3)).at(-1) as FakeStart
  const four = await anotherSession(claudes, 4)
  await expect(summary(page)).toHaveText('4 Claude-Sitzungen')
  // With room to spare, the text stands in full, without an ellipsis.
  const trigger = summary(page).getByRole('button')
  expect(await trigger.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expectPill(page, 'kassenbuch', null)

  // The session that waits is in the project behind, the one that works in front.
  await says(claudes, one, done)
  await says(claudes, two, blocked)
  await says(claudes, three, working)
  await says(claudes, four, idle)

  await expectPill(page, 'kassenbuch', 'waiting')
  await expectPill(page, 'wetterstation', 'working')
  await expect(summary(page)).toHaveText('4 Claude-Sitzungen, 1 wartet in kassenbuch')
  await expect(summary(page)).toHaveAttribute('role', 'status')
  await expect(pill(page, 'kassenbuch')).toHaveCSS('background-color', 'rgb(254, 243, 199)')
  await expect(pill(page, 'kassenbuch')).toHaveCSS('color', 'rgb(146, 64, 14)')
  await expect(pill(page, 'wetterstation')).toHaveCSS('background-color', 'rgb(220, 252, 231)')
  await expect(pill(page, 'wetterstation')).toHaveCSS('color', 'rgb(22, 101, 52)')
  await expect(mark(tab(page, 'Sitzung 1'))).toHaveAttribute('data-mark', 'working')
  await expect(mark(tab(page, 'Sitzung 2'))).toHaveAttribute('data-mark', 'idle')
  for (const project of ['kassenbuch', 'wetterstation']) {
    expect(await readable(page, project), project).toBe(true)
  }

  // In the smallest window, both projects can still be told apart and read.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(960, 600))
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(960)
  for (const project of ['kassenbuch', 'wetterstation']) {
    await expect(pill(page, project)).toBeInViewport({ ratio: 1 })
  }
  await expect(summary(page)).toBeInViewport({ ratio: 1 })

  // A waiting session wins over a working one of its project.
  await says(claudes, four, blocked)
  await expectPill(page, 'wetterstation', 'waiting')
  await expect(summary(page)).toHaveText(
    '4 Claude-Sitzungen, 2 warten in kassenbuch und wetterstation',
  )

  await says(claudes, two, working)
  await says(claudes, four, done)
  await expectPill(page, 'kassenbuch', 'working')
  await expectPill(page, 'wetterstation', 'working')
  await expect(summary(page)).toHaveText('4 Claude-Sitzungen')

  await says(claudes, three, done)
  await expectPill(page, 'wetterstation', null)

  // The sessions of a project that closes are not counted any more.
  await says(claudes, two, blocked)
  await expect(summary(page)).toHaveText('4 Claude-Sitzungen, 1 wartet in kassenbuch')
  await answerQuestions(app, proceed)
  await page.getByTitle('kassenbuch schließen').click()
  await expect(projectTab(page, 'kassenbuch')).toHaveCount(0)
  await expect(summary(page)).toHaveText('2 Claude-Sitzungen')
  expect(errors).toEqual([])
})

test('shows on the project tab that a session has finished or failed behind it, until it is seen (IDE-191)', async ({
  claudes,
}) => {
  const { page, errors } = claudes
  const [, one] = await openSession(claudes, 'kassenbuch')
  await claudes.openProjects('wetterstation')
  await projectTab(page, 'wetterstation').click()
  await says(claudes, one, working)
  await expectPill(page, 'kassenbuch', 'working')

  await says(claudes, one, done)
  await expectPill(page, 'kassenbuch', 'done')
  // Still there after other things happen; only looking at the session takes it away.
  await expectPill(page, 'wetterstation', null)
  await projectTab(page, 'kassenbuch').click()
  await expectPill(page, 'kassenbuch', null)

  // In front, nothing is to be told: the user sees it.
  await says(claudes, one, working)
  await says(claudes, one, failed)
  await expectPill(page, 'kassenbuch', null)

  await projectTab(page, 'wetterstation').click()
  await says(claudes, one, working)
  await says(claudes, one, failed)
  await expectPill(page, 'kassenbuch', 'error')
  await projectTab(page, 'kassenbuch').click()
  await expectPill(page, 'kassenbuch', null)
  expect(errors).toEqual([])
})

/** What a mark looks like: its shape without any color, and its colors without the shape. */
const looks = (session: Locator): Promise<{ shape: string; color: string }> =>
  mark(session).evaluate((element) => {
    const style = getComputedStyle(element)
    const { width, height } = element.getBoundingClientRect()
    return {
      shape: [width, height, style.borderRadius, style.clipPath, style.borderTopWidth].join(' | '),
      color: style.backgroundColor,
    }
  })

test('marks every phase with a shape of its own, and says it in words', async ({ claudes }) => {
  const { page, errors } = claudes
  const [, start] = await openSession(claudes)
  const session = tab(page, 'Sitzung 1')
  await expect(session).toHaveAttribute('data-phase', 'starting')
  await expect(mark(session)).toHaveCount(0)

  const seen = new Map<string, { shape: string; color: string }>()
  async function see(phase: string, text: string, step: FakeStep): Promise<void> {
    await says(claudes, start, step)
    await expect(mark(session)).toHaveAttribute('data-mark', phase)
    await expect(mark(session)).toBeVisible()
    await expect(mark(session)).toHaveAttribute('aria-hidden', 'true')
    await expect(session).toHaveAttribute('data-phase', phase)
    await expect(session).toHaveAccessibleDescription(text)
    await expect(session).toHaveAttribute('title', `${text}. Umbenennen mit Doppelklick oder F2`)
    seen.set(phase, await looks(session))
  }

  await see('idle', 'bereit', idle)
  await see('working', 'arbeitet', working)
  await see('waiting', 'wartet auf dich (Erlaubnis)', blocked)
  await see('done', 'fertig', done)
  await see('error', 'Fehler', failed)
  await see('ended', 'beendet', { hook: 'SessionEnd', fields: { reason: 'prompt_input_exit' } })

  expect(new Set([...seen.values()].map(({ shape }) => shape)).size, 'different shapes').toBe(6)
  // The two of the design: a green dot and an amber square.
  expect(seen.get('working')).toEqual({
    shape: '8 | 8 | 50% | none | 0px',
    color: 'rgb(21, 128, 61)',
  })
  expect(seen.get('waiting')).toEqual({
    shape: '8 | 8 | 2px | none | 0px',
    color: 'rgb(180, 83, 9)',
  })
  expect(errors).toEqual([])
})

test('counts only the sessions whose claude still runs', async ({ claudes }) => {
  const { app, page, errors } = claudes
  await claudes.openProjects('weather')
  await expect(pane(page)).toContainText('Noch keine Claude-Sitzung.')
  await expect(summary(page)).toHaveText('')

  await pane(page).getByRole('button', { name: 'Sitzung starten' }).click()
  const [one] = (await claudes.started(1)) as [FakeStart]
  await expect(summary(page)).toHaveText('1 Claude-Sitzung')
  const two = await anotherSession(claudes, 2)
  await says(claudes, one, working)
  await says(claudes, two, blocked)
  await expect(summary(page)).toHaveText('2 Claude-Sitzungen, 1 wartet in weather')
  await expectPill(page, 'weather', 'waiting')

  // Killed while it waited: nothing waits any more.
  process.kill(two.pid, 'SIGKILL')
  const gone = tab(page, 'Sitzung 2 · beendet (Signal 9)')
  await expect(mark(gone)).toHaveAttribute('data-mark', 'ended')
  await expect(summary(page)).toHaveText('1 Claude-Sitzung')
  await expectPill(page, 'weather', 'working')

  await answerQuestions(app, proceed)
  await tab(page, 'Sitzung 1').press('Delete')
  await expect(tab(page, 'Sitzung 1')).toHaveCount(0)
  await expect(summary(page)).toHaveText('')
  await expectPill(page, 'weather', null)
  expect(errors).toEqual([])
})

test('lists the running sessions behind the count and jumps to the one that is clicked', async ({
  claudes,
}) => {
  const { page, errors } = claudes
  const [, one] = await openSession(claudes, 'kassenbuch')
  await claudes.openProjects('wetterstation')
  await projectTab(page, 'wetterstation').click()
  await pane(page).getByRole('button', { name: 'Sitzung starten' }).click()
  const two = (await claudes.started(2)).at(-1) as FakeStart
  await says(claudes, one, blocked)
  await says(claudes, two, working)
  await expect(summary(page)).toHaveText('2 Claude-Sitzungen, 1 wartet in kassenbuch')

  const trigger = summary(page).getByRole('button')
  const list = page.getByTestId('sessions-window')
  const entries = list.getByTestId('session-entry')
  await trigger.click()
  await expect(list).toBeVisible()
  await expect(list.getByRole('heading', { level: 3 })).toHaveText(['kassenbuch', 'wetterstation'])
  await expect(entries).toHaveText([/Sitzung 1.*wartet auf dich/, /Sitzung 1.*arbeitet/])

  // Escape closes it and the focus goes back. Arrows move, and a click on the count closes it.
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.click()
  await expect(entries.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(entries.last()).toBeFocused()
  await trigger.click({ position: { x: 4, y: 4 }, force: true })
  await expect(list).toHaveCount(0)

  // Wetterstation is in front; a click on the waiting session of kassenbuch jumps there.
  await expect(projectTab(page, 'wetterstation')).toHaveAttribute('aria-selected', 'true')
  await trigger.click()
  await entries.first().click()
  await expect(list).toHaveCount(0)
  await expect(projectTab(page, 'kassenbuch')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'Sitzung 1')).toHaveAttribute('aria-selected', 'true')
  await expect(input(page)).toBeFocused()
  expect(errors).toEqual([])
})
