// The status of the sessions, from what claude says to what the tab shows. The fake claude
// replays what was recorded from claude 2.1.332, the sequences that mislead included
// It runs the real hook commands of the real settings file.
import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  anotherSession,
  expect,
  isAlive,
  openSession,
  pane,
  projectTab,
  tab,
  tabs,
  test,
} from './claude-fixtures'
import { answersTo, endingOf, fakeDoes, hookRuns, type FakeStep } from './fake-claude'

const report = (state: string): FakeStep => ({ report: state })
const blocked = (kind: 'permission' | 'question'): FakeStep =>
  report(
    `state=blocked:app=claude-code:kind=${kind}:msg=${Buffer.from('May I?').toString('base64')}`,
  )
const working = report('state=working:app=claude-code')
const idle = report('state=idle:app=claude-code')
const done = report('state=done:app=claude-code')

const hook = (name: string, fields?: Record<string, unknown>): FakeStep => ({ hook: name, fields })
const write = { tool_name: 'Write', tool_input: { file_path: '/tmp/note.txt', content: 'hi' } }
const ask = { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Tea?' }] } }
const notification = (type: string): FakeStep => hook('Notification', { notification_type: type })

async function expectStatus(session: Locator, phase: string, text: string): Promise<void> {
  await expect(session).toHaveAttribute('data-phase', phase)
  await expect(session).toHaveAccessibleDescription(text)
}

interface Recording {
  statusTrail: string[]
}

/** Every change of status that reaches the page from now on, as one line each. */
async function recordChanges(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const trail: string[] = []
    ;(window as unknown as Recording).statusTrail = trail
    window.endurance.claude.onStatusChanged(({ current }) => {
      const { phase, waitingReason, errorType } = current
      trail.push([phase, waitingReason ?? errorType].filter(Boolean).join(':'))
    })
  })
  return () => page.evaluate(() => (window as unknown as Recording).statusTrail)
}

test('answers the question for OSC 7501 first, and follows a session through its turns', async ({
  claudes,
}) => {
  const { page, errors, tempDir } = claudes
  const [, { pid }] = await openSession(claudes)
  const session = tab(page, 'Sitzung 1')
  const changes = await recordChanges(page)
  const does = (...steps: FakeStep[]): Promise<void> => fakeDoes(tempDir, pid, ...steps)
  await expectStatus(session, 'starting', 'startet')

  // The reply leaves before what the terminal answers to the next question of claude.
  await expect.poll(() => answersTo(tempDir, pid).length).toBe(2)
  expect(answersTo(tempDir, pid)[0]).toBe('\x1b]7501;?\x1b\\')

  // The folder-trust dialog, before any hook.
  await does(blocked('permission'))
  await expectStatus(session, 'waiting', 'wartet auf dich (Erlaubnis)')
  await does(report('state=clear'), idle, hook('SessionStart', { source: 'startup' }))
  await expectStatus(session, 'idle', 'bereit')

  await does(working, hook('UserPromptSubmit'))
  await expectStatus(session, 'working', 'arbeitet')
  await does(
    hook('PreToolUse', write),
    blocked('permission'),
    hook('PermissionRequest', write),
    notification('permission_prompt'),
  )
  await expectStatus(session, 'waiting', 'wartet auf dich (Erlaubnis)')
  // Granting it fires no hook until the tool has finished.
  await does(working)
  await expectStatus(session, 'working', 'arbeitet')
  await does(hook('PostToolUse', write), hook('PostToolBatch'))
  await does(done, hook('Stop', { background_tasks: [] }))
  await expectStatus(session, 'done', 'fertig')
  // What follows a turn and means nothing: an internal helper, and the reminder after a minute.
  await does(
    hook('SubagentStop', { agent_id: 'internal', agent_type: '', background_tasks: [] }),
    notification('idle_prompt'),
  )
  await expectStatus(session, 'done', 'fertig')

  await does(working, hook('UserPromptSubmit'))
  await expectStatus(session, 'working', 'arbeitet')
  await does(blocked('question'), hook('PermissionRequest', ask))
  await expectStatus(session, 'waiting', 'wartet auf dich (Rückfrage)')
  // Esc, like "No" in a dialog, fires no hook at all.
  await does(idle)
  await expectStatus(session, 'idle', 'bereit')

  await does(working, hook('UserPromptSubmit'))
  await expectStatus(session, 'working', 'arbeitet')
  await does(report('state=error:app=claude-code'))
  await expectStatus(session, 'error', 'Fehler')
  await does(hook('StopFailure', { error: 'server_error' }), notification('idle_prompt'))

  await expect.poll(changes).toEqual([
    'waiting:permission',
    'idle',
    'working',
    'waiting:permission',
    'working',
    'done',
    'working',
    'waiting:question',
    'idle',
    'working',
    'error',
    'error:server_error',
  ])
  // Every hook was run as claude runs it: it succeeded, in silence, and did not take long.
  const runs = hookRuns(tempDir, pid)
  expect(runs).toHaveLength(15)
  expect(runs.filter(({ status, output }) => status !== 0 || output !== '')).toEqual([])
  expect(Math.max(...runs.map(({ ms }) => ms))).toBeLessThan(900)
  await expect(tabs(page)).toHaveText(['Sitzung 1'])
  expect(errors).toEqual([])
})

test('knows the status of sessions whose tab or project is not in front', async ({ claudes }) => {
  const { page, errors, tempDir } = claudes
  const [, one] = await openSession(claudes, 'cash')
  const two = await anotherSession(claudes, 2)
  // Opens a second project and brings it to the front.
  await claudes.openProjects('weather')
  await projectTab(page, 'weather').click()
  await expect(pane(page)).toContainText('Noch keine Claude-Sitzung.')
  const changes = await recordChanges(page)
  // The tabs of the project behind: in the page, not to be seen.
  const behind = (phase: string): Locator => page.locator(`[role="tab"][data-phase="${phase}"]`)

  await fakeDoes(tempDir, one.pid, blocked('question'))
  await fakeDoes(tempDir, two.pid, working)

  await expect(behind('waiting')).toHaveText('Sitzung 1')
  await expect(behind('waiting')).toBeHidden()
  await expect(behind('working')).toHaveText('Sitzung 2')
  await expect(behind('working')).toBeHidden()
  await expect.poll(async () => (await changes()).sort()).toEqual(['waiting:question', 'working'])

  await projectTab(page, 'cash').click()
  await expectStatus(tab(page, 'Sitzung 1'), 'waiting', 'wartet auf dich (Rückfrage)')
  await expectStatus(tab(page, 'Sitzung 2'), 'working', 'arbeitet')
  expect(errors).toEqual([])
})

test('makes do with the hooks if claude sends no reports', async ({ claudes }) => {
  const { page, errors, tempDir } = claudes
  const [, { pid }] = await openSession(claudes)
  const session = tab(page, 'Sitzung 1')
  const does = (...steps: FakeStep[]): Promise<void> => fakeDoes(tempDir, pid, ...steps)
  const subagent = { agent_id: 'sub' }

  await does(hook('SessionStart', { source: 'startup' }))
  await expectStatus(session, 'idle', 'bereit')
  await does(hook('UserPromptSubmit'), hook('PreToolUse', write))
  await expectStatus(session, 'working', 'arbeitet')
  await does(hook('PermissionRequest', write), notification('permission_prompt'))
  await expectStatus(session, 'waiting', 'wartet auf dich (Erlaubnis)')
  await does(hook('PostToolUse', write))
  await expectStatus(session, 'working', 'arbeitet')
  // The main agent stops while a helper in the background goes on, which then needs the user.
  await does(
    hook('Stop', { background_tasks: [{ id: 'sub', type: 'subagent', status: 'running' }] }),
  )
  await expectStatus(session, 'working', 'arbeitet')
  await does(hook('PermissionRequest', { ...ask, ...subagent }), hook('PostToolBatch'))
  await expectStatus(session, 'waiting', 'wartet auf dich (Rückfrage)')
  await does(hook('PostToolUse', { ...ask, ...subagent }))
  await expectStatus(session, 'working', 'arbeitet')
  await does(hook('Stop', { background_tasks: [] }))
  await expectStatus(session, 'done', 'fertig')

  await does(hook('UserPromptSubmit'), hook('StopFailure', { error: 'rate_limit' }))
  await expectStatus(session, 'error', 'Fehler')
  await does(notification('idle_prompt'))
  await expectStatus(session, 'error', 'Fehler')
  // /clear: the session ends, claude goes on.
  await does(hook('SessionEnd', { reason: 'clear' }))
  await expectStatus(session, 'idle', 'bereit')
  await does(hook('SessionEnd', { reason: 'prompt_input_exit' }))
  await expectStatus(session, 'ended', 'beendet')
  expect(isAlive(pid)).toBe(true)
  expect(errors).toEqual([])
})

test('keeps its hooks to itself, and to the time that claude runs', async ({ claudes }) => {
  const { app, page, errors, tempDir, userData } = claudes
  const [weather, one] = await openSession(claudes)
  const two = await anotherSession(claudes, 2)
  const settingsOf = ({ args }: { args: string[] }): string =>
    args[args.indexOf('--settings') + 1] ?? ''
  const curlOf = (start: { args: string[] }): string =>
    settingsOf(start).replace(/json$/, 'curl')
  const hooksFolder = join(userData, 'claude-hooks')

  for (const start of [one, two]) {
    expect(settingsOf(start).startsWith(`${hooksFolder}/`)).toBe(true)
    expect(statSync(settingsOf(start)).mode & 0o777).toBe(0o600)
    expect(statSync(curlOf(start)).mode & 0o777).toBe(0o600)
  }
  const token = /\/([0-9a-f]{64})"/.exec(readFileSync(curlOf(one), 'utf8'))?.[1] ?? ''
  expect(token).toHaveLength(64)
  expect(readFileSync(curlOf(two), 'utf8')).not.toContain(token)
  const processList = execFileSync('/bin/ps', ['-axww', '-o', 'command='], { encoding: 'utf8' })
  expect(processList).toContain(settingsOf(one))
  expect(processList).not.toContain(token)
  // No settings of the user or the project have been written.
  expect(existsSync(join(tempDir, 'home', '.claude'))).toBe(false)
  expect(existsSync(join(weather, '.claude'))).toBe(false)

  // Killed, claude runs no SessionEnd: the end of its process says it.
  await fakeDoes(tempDir, two.pid, working)
  await expectStatus(tab(page, 'Sitzung 2'), 'working', 'arbeitet')
  process.kill(two.pid, 'SIGKILL')
  await expect(tab(page, 'Sitzung 2 · beendet (Signal 9)')).toHaveAttribute('data-phase', 'ended')
  await expect.poll(() => [settingsOf(two), curlOf(two)].filter(existsSync)).toEqual([])
  expect(existsSync(settingsOf(one))).toBe(true)

  // Closing the app: claude still reaches it with SessionEnd, and nothing is left behind.
  await fakeDoes(tempDir, one.pid, hook('SessionStart', { source: 'startup' }))
  await app.close()

  expect(endingOf(tempDir, one.pid)).toEqual(['hangup', 'saved'])
  expect(hookRuns(tempDir, one.pid).map(({ event, status, output }) => [event, status, output]))
    .toEqual([
      ['SessionStart', 0, ''],
      ['SessionEnd', 0, ''],
    ])
  expect(readdirSync(hooksFolder)).toEqual([])
  expect(errors).toEqual([])
})
