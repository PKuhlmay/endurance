// The macOS notification of a session that waits where the user does not see it. No test shows a
// real one: the app of a hidden run only notifies through what the test puts in place here. The
// same goes for the window: a click brings it to the front, so those calls are replaced too.
import type { ElectronApplication } from '@playwright/test'
import {
  addSession,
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
import { fakeDoes, type FakeStep } from './fake-claude'
import { answerQuestions, proceed } from './harness'

const report = (state: string): FakeStep => ({ report: state })
const blocked = (kind: 'permission' | 'question'): FakeStep =>
  report(`state=blocked:app=claude-code:kind=${kind}`)
const working = report('state=working:app=claude-code')

interface DesktopStub {
  notifications: {
    title: string
    body: string
    shown: boolean
    closed: boolean
    listeners: Map<string, () => void>
  }[]
  /** What `isFocused` of the window says. */
  focused: boolean
  /** What a click has done with window and app, in order. */
  calls: string[]
}

declare global {
  // In the main process of the app under test.
  var desktopStub: DesktopStub
}

/**
 * Replaces the notifications, and everything that would put the window or the app on the screen.
 * The window counts as minimized and, until told otherwise, as not in the foreground.
 */
async function stubDesktop(app: ElectronApplication): Promise<void> {
  const replaced = await app.evaluate(({ app: application, BrowserWindow }) => {
    const stub: DesktopStub = { notifications: [], focused: false, calls: [] }
    globalThis.desktopStub = stub
    globalThis.testNotification = ({ title, body }) => {
      const entry = {
        title: String(title),
        body: String(body),
        shown: false,
        closed: false,
        listeners: new Map<string, () => void>(),
      }
      stub.notifications.push(entry)
      const notification = {
        on(event: string, listener: () => void) {
          entry.listeners.set(event, listener)
          return notification
        },
        show: () => void (entry.shown = true),
        close: () => void (entry.closed = true),
      }
      return notification as unknown as ReturnType<NonNullable<typeof testNotification>>
    }

    const [window] = BrowserWindow.getAllWindows()
    if (!window) return false
    const record = (call: string) => () => void stub.calls.push(call)
    const show = record('show')
    const focus = record('focus')
    const restore = record('restore')
    const activate = record('activate app')
    window.isFocused = () => stub.focused
    window.isMinimized = () => true
    window.show = show
    window.focus = focus
    window.restore = restore
    application.focus = activate
    return (
      window.show === show &&
      window.focus === focus &&
      window.restore === restore &&
      application.focus === activate
    )
  })
  // Otherwise a click in the test would show the window on the user's screen.
  expect(replaced, 'window and app are stubbed').toBe(true)
}

/** The notifications so far, one line each. */
const notifications = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() =>
    globalThis.desktopStub.notifications.map(({ title, body, shown, closed }) =>
      [title, body, closed ? 'closed' : shown ? 'shown' : 'created'].join(' | '),
    ),
  )

/** What the user does with the notification. */
const click = (app: ElectronApplication, index: number): Promise<void> =>
  app.evaluate((_electron, at) => {
    globalThis.desktopStub.notifications[at]?.listeners.get('click')?.()
  }, index)

const setFocused = (app: ElectronApplication, focused: boolean): Promise<void> =>
  app.evaluate((_electron, value) => void (globalThis.desktopStub.focused = value), focused)

const windowCalls = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => globalThis.desktopStub.calls)

const broughtToFront = ['restore', 'show', 'focus', 'activate app']

/** Waits until the status of a session has arrived, also behind other tabs and projects. */
const expectPhases = async ({ page }: Claudes, phase: string, count: number): Promise<void> => {
  await expect(page.locator(`[role="tab"][data-phase="${phase}"]`)).toHaveCount(count)
}

test('notifies while Endurance is in the background, until the session goes on', async ({
  claudes,
}) => {
  const { app, errors, tempDir } = claudes
  await stubDesktop(app)
  const [, { pid }] = await openSession(claudes)
  const does = (...steps: FakeStep[]): Promise<void> => fakeDoes(tempDir, pid, ...steps)

  await does(blocked('permission'))
  const first = 'Sitzung 1 · weather | Claude wartet auf dich (Erlaubnis)'
  await expect.poll(() => notifications(app)).toEqual([`${first} | shown`])

  // Another reason is no new wait.
  await does(blocked('question'))
  await expectPhases(claudes, 'waiting', 1)
  await does(working)
  await expect.poll(() => notifications(app)).toEqual([`${first} | closed`])

  await does(blocked('question'))
  await expect.poll(() => notifications(app)).toEqual([
    `${first} | closed`,
    'Sitzung 1 · weather | Claude wartet auf dich (Rückfrage) | shown',
  ])
  expect(await windowCalls(app)).toEqual([])
  expect(errors).toEqual([])
})

test('stays quiet about the project in front, and a click leads into the session', async ({
  claudes,
}) => {
  const { app, page, errors, tempDir } = claudes
  await stubDesktop(app)
  await setFocused(app, true)
  const [, one] = await openSession(claudes, 'cash')
  await anotherSession(claudes, 2)

  // In front: nothing, also not for the session behind the other tab.
  await fakeDoes(tempDir, one.pid, blocked('question'))
  await expectPhases(claudes, 'waiting', 1)
  expect(await notifications(app)).toEqual([])
  await fakeDoes(tempDir, one.pid, working)

  await claudes.openProjects('weather')
  await projectTab(page, 'weather').click()
  await expect(pane(page)).toContainText('Noch keine Claude-Sitzung.')
  await fakeDoes(tempDir, one.pid, blocked('permission'))

  await expect.poll(() => notifications(app)).toEqual([
    'Sitzung 1 · cash | Claude wartet auf dich (Erlaubnis) | shown',
  ])
  await click(app, 0)

  await expect(projectTab(page, 'cash')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'Sitzung 1')).toHaveAttribute('aria-selected', 'true')
  await expect(input(page)).toBeFocused()
  expect(await windowCalls(app)).toEqual(broughtToFront)
  expect(errors).toEqual([])
})

test('takes back what is outdated, and a late click only brings the window', async ({
  claudes,
}) => {
  const { app, page, errors, tempDir } = claudes
  await stubDesktop(app)
  const [, one] = await openSession(claudes, 'cash')
  await claudes.openProjects('weather')
  await projectTab(page, 'weather').click()
  await addSession(page).click()
  const two = (await claudes.started(2))[1]
  if (!two) throw new Error('no claude')
  await expect(input(page)).toBeFocused()

  await fakeDoes(tempDir, one.pid, blocked('permission'))
  await expect.poll(() => notifications(app)).toHaveLength(1)
  await fakeDoes(tempDir, two.pid, blocked('question'))
  await expect.poll(() => notifications(app)).toHaveLength(2)

  // A claude that ends waits no more.
  process.kill(two.pid, 'SIGKILL')
  await expect.poll(async () => (await notifications(app))[1]).toMatch(/\| closed$/)
  expect((await notifications(app))[0]).toMatch(/\| shown$/)

  // Nor does one whose project is closed.
  await answerQuestions(app, proceed)
  await page.getByTitle('cash schließen').click()
  await expect(projectTab(page, 'cash')).toHaveCount(0)
  await expect.poll(async () => (await notifications(app))[0]).toMatch(/\| closed$/)

  // A click that was under way meanwhile finds neither project nor session.
  await click(app, 0)
  await expect.poll(() => windowCalls(app)).toEqual(broughtToFront)
  await expect(projectTab(page, 'weather')).toHaveAttribute('aria-selected', 'true')
  expect(errors).toEqual([])
})

test('switches behind a dialog that lies over the workbench, and leaves it open', async ({
  claudes,
}) => {
  const { app, page, errors, tempDir } = claudes
  await stubDesktop(app)
  const [, one] = await openSession(claudes, 'cash')
  await anotherSession(claudes, 2)
  await claudes.openProjects('weather')
  await projectTab(page, 'weather').click()
  await fakeDoes(tempDir, one.pid, blocked('question'))
  await expect.poll(() => notifications(app)).toHaveLength(1)

  await page.getByRole('button', { name: 'Projektauswahl anzeigen' }).click()
  const chooser = page.getByRole('dialog', { name: 'Projektauswahl' })
  await expect(chooser).toBeVisible()

  await click(app, 0)

  // The tabs behind it are inert, so they are asked by what they are, not by their role.
  const selected = page.locator('[role="tab"][aria-selected="true"]')
  // By the name alone: a waiting project also says so on its tab.
  const name = page.getByText('cash', { exact: true })
  await expect(selected.filter({ has: name })).toHaveCount(1)
  await expect(chooser).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(chooser).toHaveCount(0)
  await expect(projectTab(page, 'cash')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'Sitzung 1')).toHaveAttribute('aria-selected', 'true')
  expect(errors).toEqual([])
})
