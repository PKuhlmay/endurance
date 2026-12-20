// Claude sessions across restarts of the built app. As in every spec, claude is the fake one.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  addSession,
  anotherSession,
  expect,
  input,
  nameField,
  openSession,
  pane,
  projectTab,
  tab,
  tabs,
  terminalState,
  test,
  type Claudes,
} from './claude-fixtures'
import { fakeDoes, fakeStarts, typedInto, type FakeStart } from './fake-claude'
import { answerQuestions, launchApp, proceed, questions } from './harness'

/** A run of the app after the first one, which is the one of the fixture. */
interface Run {
  app: ElectronApplication
  page: Page
  /** Page errors and console errors. */
  errors: string[]
}

/** The runs that a test started itself. */
const runs: ElectronApplication[] = []
// Before the fixture checks that no claude is left.
test.afterEach(async () => {
  for (const app of runs.splice(0)) {
    await answerQuestions(app, proceed).catch(() => {})
    await app.close().catch(() => {})
  }
})

/** Quits, which ends claude, and starts again on the same data. */
async function restart(
  claudes: Claudes,
  app: ElectronApplication,
  whileQuit: () => void = () => {},
): Promise<Run> {
  await answerQuestions(app, proceed)
  await app.close()
  whileQuit()
  const next = await launchApp(claudes.userData, join(claudes.tempDir, 'zsh'), {
    HOME: join(claudes.tempDir, 'home'),
  })
  runs.push(next.app)
  const errors: string[] = []
  next.page.on('pageerror', (error) => errors.push(error.message))
  next.page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return { ...next, errors }
}

const stateFile = (claudes: Claudes): string => join(claudes.userData, 'state.json')

/** Changes what is saved, for example as if a session had worked in another folder. */
function editSaved(claudes: Claudes, change: (text: string) => string): void {
  writeFileSync(stateFile(claudes), change(readFileSync(stateFile(claudes), 'utf8')))
}

/** As if the first saved session had worked in this folder. */
const moveSession = (claudes: Claudes, folder: string) => (): void =>
  editSaved(claudes, (text) => {
    const state = JSON.parse(text) as {
      projects: { claude?: { sessions: { folder: string }[] } }[]
    }
    const session = state.projects[0]?.claude?.sessions[0]
    expect(session, 'the session has been saved').toBeDefined()
    if (session) session.folder = folder
    return JSON.stringify(state)
  })

/** The option that names the conversation, and its id. */
const conversation = (start: FakeStart | undefined): string[] => start?.args.slice(0, 2) ?? []

const notice = (page: Page): Locator => pane(page).getByTestId('resume-notice')
const noticeButton = (page: Page, name: string): Locator =>
  notice(page).getByRole('button', { name, exact: true })

const noConversation = (claudes: Claudes): string => join(claudes.tempDir, 'no-conversation')

test('brings the sessions back after a restart and resumes them', async ({ claudes }) => {
  const { app, page, tempDir } = claudes
  const [weather = '', cash = ''] = await claudes.openProjects('weather', 'cash')
  await addSession(page).click()
  const [one] = await claudes.started(1)
  await expect(input(page)).toBeFocused()
  const two = await anotherSession(claudes, 2)
  await tab(page, 'Sitzung 2').dblclick()
  await nameField(page).fill('Diagramme')
  await page.keyboard.press('Enter')
  await projectTab(page, 'cash').click()
  const other = await anotherSession(claudes, 3)
  await projectTab(page, 'weather').click()
  // As after /clear: claude goes on under a new id, which only its hooks tell.
  const cleared = randomUUID()
  await fakeDoes(
    tempDir,
    one?.pid ?? 0,
    { hook: 'SessionEnd', fields: { reason: 'clear' } },
    { hook: 'SessionStart', fields: { source: 'clear', session_id: cleared } },
  )
  // One ends by itself: its tab stays, so it is a session still.
  await tab(page, 'Diagramme').click()
  await expect(input(page)).toBeFocused()
  await page.keyboard.type('!')
  await expect(tabs(page)).toHaveText(['Sitzung 1', 'Diagramme · beendet (Code 3)'])
  await tab(page, 'Sitzung 1').click()

  const next = await restart(claudes, app)

  const resumed = (await claudes.started(6)).slice(3)
  expect(resumed.map((start) => [start.cwd, ...conversation(start)].join(' ')).sort()).toEqual(
    [
      `${weather} --resume ${cleared}`,
      `${weather} --resume ${two.args[1]}`,
      `${cash} --resume ${other.args[1]}`,
    ].sort(),
  )
  expect(resumed.map((start) => start.args[2])).toEqual(['--settings', '--settings', '--settings'])
  await expect(tabs(next.page)).toHaveText(['Sitzung 1', 'Diagramme'])
  await expect(tab(next.page, 'Sitzung 1')).toHaveAttribute('aria-selected', 'true')
  await expect(notice(next.page)).toHaveCount(0)
  // The terminal and the status work as for a new session.
  const front = resumed.find((start) => start.args[1] === cleared)?.pid ?? 0
  await expect.poll(async () => (await terminalState(next.page)).text).toContain('Fake Claude ')
  await fakeDoes(tempDir, front, { report: 'state=idle' })
  await expect(tab(next.page, 'Sitzung 1')).toHaveAttribute('data-phase', 'idle')
  await input(next.page).focus()
  await next.page.keyboard.type('weiter')
  await expect.poll(() => typedInto(tempDir, front)).toBe('weiter')

  // The one of the project behind runs too.
  await projectTab(next.page, 'cash').click()
  await expect(tabs(next.page)).toHaveText(['Sitzung 1'])
  await expect.poll(async () => (await terminalState(next.page)).text).toContain('Fake Claude ')
  expect(fakeStarts(tempDir)).toHaveLength(6)
  expect(next.errors).toEqual([])
})

test('forgets a session whose tab is closed', async ({ claudes }) => {
  const { app, page } = claudes
  await openSession(claudes)
  const two = await anotherSession(claudes, 2)
  await answerQuestions(app, proceed)
  await pane(page).getByTitle('Sitzung 1 schließen').click()
  await expect(tabs(page)).toHaveText(['Sitzung 2'])

  const next = await restart(claudes, app)

  const [, , resumed] = await claudes.started(3)
  expect(conversation(resumed)).toEqual(['--resume', two.args[1]])
  await expect(tabs(next.page)).toHaveText(['Sitzung 2'])
  await expect(tab(next.page, 'Sitzung 2')).toHaveAttribute('aria-selected', 'true')
  expect(next.errors).toEqual([])
})

test('resumes nothing if the last projects are not to be opened again', async ({ claudes }) => {
  const { app, tempDir } = claudes
  const [weather] = await openSession(claudes)
  // First with the switch on, so that its being off is what makes the difference.
  const second = await restart(claudes, app)
  await claudes.started(2)
  await expect(tabs(second.page)).toHaveText(['Sitzung 1'])

  const third = await restart(claudes, second.app, () =>
    editSaved(claudes, (text) => {
      expect(text).toContain('"restoreOnStart": true')
      return text.replace('"restoreOnStart": true', '"restoreOnStart": false')
    }),
  )

  await expect(third.page.getByTestId('start-screen')).toBeVisible()
  await third.app.evaluate((_electron, folder) => {
    globalThis.dialogStub.folders = [folder]
  }, weather)
  await third.page.getByRole('button', { name: 'Ordner öffnen …' }).click()
  await expect(pane(third.page)).toContainText('Noch keine Claude-Sitzung.')
  await expect(tabs(third.page)).toHaveCount(0)
  expect(fakeStarts(tempDir)).toHaveLength(2)
  expect(third.errors).toEqual([])
})

test('says that a conversation cannot be resumed, and begins a new one on request', async ({
  claudes,
}) => {
  const { app, tempDir } = claudes
  const [weather, one] = await openSession(claudes)
  const before = one.args[1] ?? ''

  const next = await restart(claudes, app, () => writeFileSync(noConversation(claudes), ''))

  const [, refused] = await claudes.started(2)
  expect(conversation(refused)).toEqual(['--resume', before])
  await expect(notice(next.page)).toContainText('„Sitzung 1“ ließ sich nicht fortsetzen')
  await expect(tabs(next.page)).toHaveText(['Sitzung 1 · beendet (Code 1)'])
  // What claude itself says stays to be read. The narrow column wraps the line.
  await expect
    .poll(async () => (await terminalState(next.page)).text.replaceAll('\n', ''))
    .toContain(`No conversation found with session ID: ${before}`)

  await noticeButton(next.page, 'Neu beginnen').click()

  const [, , fresh] = await claudes.started(3)
  const [option, after] = conversation(fresh)
  expect(option).toBe('--session-id')
  expect(after).not.toBe(before)
  expect(fresh?.cwd).toBe(weather)
  await expect(notice(next.page)).toHaveCount(0)
  await expect(tabs(next.page)).toHaveText(['Sitzung 1'])
  await expect(input(next.page)).toBeFocused()
  await next.page.keyboard.type('neu')
  await expect.poll(() => typedInto(tempDir, fresh?.pid ?? 0)).toBe('neu')

  // The new conversation is the one from now on.
  const third = await restart(claudes, next.app, () => rmSync(noConversation(claudes)))
  const [, , , again] = await claudes.started(4)
  expect(conversation(again)).toEqual(['--resume', after])
  await expect(tabs(third.page)).toHaveText(['Sitzung 1'])
  await expect(notice(third.page)).toHaveCount(0)
  expect([...next.errors, ...third.errors]).toEqual([])
})

test('offers to try again, and to close without a question', async ({ claudes }) => {
  const { app } = claudes
  const [, one] = await openSession(claudes)
  const id = one.args[1] ?? ''
  const next = await restart(claudes, app, () => writeFileSync(noConversation(claudes), ''))
  await claudes.started(2)

  await noticeButton(next.page, 'Erneut versuchen').click()

  const [, , refused] = await claudes.started(3)
  expect(conversation(refused)).toEqual(['--resume', id])
  await expect(notice(next.page)).toContainText('ließ sich nicht fortsetzen')
  // It works this time.
  rmSync(noConversation(claudes))
  await noticeButton(next.page, 'Erneut versuchen').click()
  const [, , , resumed] = await claudes.started(4)
  expect(conversation(resumed)).toEqual(['--resume', id])
  await expect(notice(next.page)).toHaveCount(0)
  await expect(tabs(next.page)).toHaveText(['Sitzung 1'])

  const third = await restart(claudes, next.app, () =>
    writeFileSync(noConversation(claudes), ''),
  )
  await claudes.started(5)
  await expect(notice(third.page)).toContainText('ließ sich nicht fortsetzen')
  await answerQuestions(third.app, proceed)
  await noticeButton(third.page, 'Sitzung schließen').click()

  await expect(tabs(third.page)).toHaveCount(0)
  await expect(notice(third.page)).toHaveCount(0)
  await expect(addSession(third.page)).toBeFocused()
  expect(await questions(third.app)).toEqual([])
  const fourth = await restart(claudes, third.app)
  await expect(pane(fourth.page)).toContainText('Noch keine Claude-Sitzung.')
  expect(fakeStarts(claudes.tempDir)).toHaveLength(5)
})

test('resumes in the folder of the session, and never in another one instead', async ({
  claudes,
}) => {
  const { app, tempDir } = claudes
  const [, one] = await openSession(claudes)
  // Outside of the project, as a Git worktree of its own would be; not there yet.
  const worktree = join(tempDir, 'worktrees', 'weather-feature')

  const next = await restart(claudes, app, moveSession(claudes, worktree))

  await expect(notice(next.page)).toContainText(`ist nicht mehr da: ${worktree}`)
  await expect(tabs(next.page)).toHaveText(['Sitzung 1 · nicht gestartet'])
  await expect(noticeButton(next.page, 'Neu beginnen')).toHaveCount(0)
  await expect(noticeButton(next.page, 'Im Projektordner neu beginnen')).toBeVisible()
  expect(fakeStarts(tempDir)).toHaveLength(1)

  mkdirSync(worktree, { recursive: true })
  await noticeButton(next.page, 'Erneut versuchen').click()

  const [, resumed] = await claudes.started(2)
  expect(conversation(resumed)).toEqual(['--resume', one.args[1]])
  expect(resumed?.cwd).toBe(worktree)
  await expect(notice(next.page)).toHaveCount(0)
  // And it is saved as it was.
  const third = await restart(claudes, next.app)
  const [, , again] = await claudes.started(3)
  expect(again?.cwd).toBe(worktree)
  expect(third.errors).toEqual([])
})

test('moves a session without its folder to the project only on request', async ({ claudes }) => {
  const { app, tempDir } = claudes
  const [weather, one] = await openSession(claudes)
  const next = await restart(claudes, app, moveSession(claudes, join(tempDir, 'gone')))
  await expect(notice(next.page)).toContainText('ist nicht mehr da')
  expect(fakeStarts(tempDir)).toHaveLength(1)

  await noticeButton(next.page, 'Im Projektordner neu beginnen').click()

  const [, fresh] = await claudes.started(2)
  expect(fresh?.cwd).toBe(weather)
  expect(fresh?.args[0]).toBe('--session-id')
  expect(fresh?.args[1]).not.toBe(one.args[1])
  await expect(notice(next.page)).toHaveCount(0)
  await expect(input(next.page)).toBeFocused()
})

/** What a claude tells that comes up for a new conversation and is then sent nothing. */
const comesUp = (tempDir: string, pid: number): Promise<void> =>
  fakeDoes(
    tempDir,
    pid,
    { hook: 'SessionStart', fields: { source: 'startup' } },
    { report: 'state=idle' },
  )

test('begins anew without a word where a session has never got a prompt', async ({ claudes }) => {
  const { app, tempDir } = claudes
  const [weather, one] = await openSession(claudes)
  const before = one.args[1] ?? ''
  await comesUp(tempDir, one.pid)

  const next = await restart(claudes, app, () => writeFileSync(noConversation(claudes), ''))

  // Resumed first, as every session is, and only then replaced.
  const [, refused, fresh] = await claudes.started(3)
  expect(conversation(refused)).toEqual(['--resume', before])
  const [option, after = ''] = conversation(fresh)
  expect(option).toBe('--session-id')
  expect(after).not.toBe(before)
  expect(fresh?.cwd).toBe(weather)
  await expect(tabs(next.page)).toHaveText(['Sitzung 1'])
  await expect(notice(next.page)).toHaveCount(0)
  // Nothing the user has asked for: the cursor stays out of it.
  await expect(input(next.page)).not.toBeFocused()
  await input(next.page).focus()
  await next.page.keyboard.type('neu')
  await expect.poll(() => typedInto(tempDir, fresh?.pid ?? 0)).toBe('neu')
  // What has been typed counts only once claude says that it has got a prompt.
  await comesUp(tempDir, fresh?.pid ?? 0)

  // The new one has got no prompt either, and so it goes on. A cursor in it stays in it.
  const hold = join(tempDir, 'hold-refusal')
  const third = await restart(claudes, next.app, () => writeFileSync(hold, ''))
  const [, , , again] = await claudes.started(4)
  expect(conversation(again)).toEqual(['--resume', after])
  await input(third.page).focus()
  await expect(input(third.page)).toBeFocused()
  rmSync(hold)

  const [, , , , replacement] = await claudes.started(5)
  expect(replacement?.args[0]).toBe('--session-id')
  await expect(input(third.page)).toBeFocused()
  await third.page.keyboard.type('weiter')
  await expect.poll(() => typedInto(tempDir, replacement?.pid ?? 0)).toBe('weiter')
  await expect(notice(third.page)).toHaveCount(0)
  expect([...next.errors, ...third.errors]).toEqual([])
})

test('asks about a session that got its first prompt right before the quit', async ({
  claudes,
}) => {
  const { app, tempDir } = claudes
  const [, one] = await openSession(claudes)
  await comesUp(tempDir, one.pid)
  // Quit at once, well within the time that a save may wait.
  await fakeDoes(tempDir, one.pid, { hook: 'UserPromptSubmit', fields: { prompt: 'Hallo' } })

  const next = await restart(claudes, app, () => writeFileSync(noConversation(claudes), ''))

  await expect(notice(next.page)).toContainText('„Sitzung 1“ ließ sich nicht fortsetzen')
  await expect(tabs(next.page)).toHaveText(['Sitzung 1 · beendet (Code 1)'])
  expect(fakeStarts(tempDir)).toHaveLength(2)
  expect(next.errors).toEqual([])
})

test('offers to continue, begin anew or close a session whose claude has ended (IDE-191)', async ({
  claudes,
}) => {
  const { page, app, tempDir } = claudes
  const [weather, one] = await openSession(claudes)
  const id = one.args[1] ?? ''
  await answerQuestions(app, proceed)

  // "!" makes the fake claude end, as `/exit` or a crash would.
  await page.keyboard.type('!')

  await expect(tabs(page)).toHaveText(['Sitzung 1 · beendet (Code 3)'])
  await expect(notice(page)).toContainText('„Sitzung 1“ ist beendet')
  await expect(notice(page).getByRole('button')).toHaveText([
    'Fortsetzen',
    'Neu beginnen',
    'Sitzung schließen',
  ])
  // Nothing starts by itself.
  expect(fakeStarts(tempDir)).toHaveLength(1)

  // By keyboard: continue the conversation.
  await noticeButton(page, 'Fortsetzen').focus()
  await page.keyboard.press('Enter')
  const [, resumed] = await claudes.started(2)
  expect(conversation(resumed)).toEqual(['--resume', id])
  expect(resumed?.cwd).toBe(weather)
  await expect(notice(page)).toHaveCount(0)
  await expect(tabs(page)).toHaveText(['Sitzung 1'])
  await expect(input(page)).toBeFocused()

  // Begin anew: another conversation.
  await page.keyboard.type('!')
  await noticeButton(page, 'Neu beginnen').click()
  const [, , fresh] = await claudes.started(3)
  const [option, after] = conversation(fresh)
  expect(option).toBe('--session-id')
  expect(after).not.toBe(id)
  await expect(notice(page)).toHaveCount(0)

  // Close the session, which asks nothing: its claude is gone.
  await page.keyboard.type('!')
  await noticeButton(page, 'Sitzung schließen').click()
  await expect(tabs(page)).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
  expect(await questions(app)).toEqual([])
  expect(fakeStarts(tempDir)).toHaveLength(3)
})
