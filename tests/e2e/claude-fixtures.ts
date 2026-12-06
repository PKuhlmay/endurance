// What the specs of the Claude sessions share: a fake claude in the PATH of the test's own
// shell profile, and the ways to the column of the sessions.
import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import { fakeStarts, installFakeClaude, type FakeStart } from './fake-claude'
import { answerQuestions, expect, proceed, test as base, type Endurance } from './harness'

/*
 * No test runs the real claude. The PATH of the test's shell is set here as a whole: the folder
 * of the fake one and the system folders. The home folder of the app is an empty one, so that
 * claude is not found there either, should the login shell ever fail.
 */
const zshrc = [
  'export PATH="${ZDOTDIR:h}/bin:/usr/bin:/bin:/usr/sbin:/sbin"',
  // Something the user sets on purpose.
  'export CLAUDE_CONFIG_DIR="${ZDOTDIR:h}/claude-config"',
  'unset HISTFILE',
  'bindkey -e',
  "PS1='%% '",
  '[[ -t 0 ]] && : > "$ZDOTDIR/shell-$$"',
  '',
].join('\n')

export const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export interface Claudes extends Endurance {
  /** Waits until so many fake claudes have started. */
  started(count: number): Promise<FakeStart[]>
}

export const test = base.extend<{ installed: boolean; claudes: Claudes }>({
  zshrc,
  ownHome: true,
  // As if Endurance were started from within a Claude Code session.
  launchVariables: { CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', GIT_EDITOR: 'true' },

  installed: [true, { option: true }],
  claudes: async ({ endurance, installed }, use) => {
    const { tempDir, app } = endurance
    if (installed) installFakeClaude(tempDir, join(tempDir, 'bin'))
    const seen = new Set<number>()
    const started = async (count: number): Promise<FakeStart[]> => {
      await expect.poll(() => fakeStarts(tempDir).length, { message: 'claude starts' }).toBe(count)
      const starts = fakeStarts(tempDir)
      for (const { pid } of starts) seen.add(pid)
      return starts
    }

    await use({ ...endurance, started })

    for (const { pid } of fakeStarts(tempDir)) seen.add(pid)
    // Quitting ends what is left; no test may leave a claude behind.
    await answerQuestions(app, proceed).catch(() => {})
    await app.close().catch(() => {})
    const left = (): number[] => [...seen].filter(isAlive)
    try {
      await expect.poll(left, { message: 'processes left behind' }).toEqual([])
    } finally {
      for (const pid of left()) process.kill(pid, 'SIGKILL')
    }
  },
})

export const pane = (page: Page): Locator =>
  page.getByTestId('claude-pane').filter({ visible: true })
export const tabList = (page: Page): Locator =>
  pane(page).getByRole('tablist', { name: 'Offene Claude-Sitzungen' })
export const tabs = (page: Page): Locator => tabList(page).getByRole('tab')
export const tab = (page: Page, name: string): Locator =>
  tabList(page).getByRole('tab', { name, exact: true })
export const shownTerminal = (page: Page): Locator =>
  pane(page).locator('.xterm').filter({ visible: true })
export const input = (page: Page): Locator => shownTerminal(page).locator('textarea')
export const addSession = (page: Page): Locator =>
  pane(page).getByRole('button', { name: 'Neue Claude-Sitzung' })
export const nameField = (page: Page): Locator =>
  pane(page).getByRole('textbox', { name: 'Name der Sitzung' })
export const projectTab = (page: Page, name: string): Locator =>
  page.getByRole('tablist', { name: 'Offene Projekte' }).getByRole('tab', { name, exact: true })

/** Text and size of the Claude terminal in front, read from the store of the running app. */
export function terminalState(page: Page): Promise<{ text: string; size: string }> {
  return page.evaluate(() => {
    interface Display {
      terminal: {
        cols: number
        rows: number
        buffer: {
          active: {
            length: number
            getLine(index: number): { translateToString(trim: boolean): string } | undefined
          }
        }
      }
    }
    interface Stores {
      get(name: 'projects'): { activeId: string }
      get(name: 'claude'): {
        stateOf(projectId: string): { activeId: string }
        displayOf(id: string): Display
      }
    }
    const root = document.querySelector('#app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Stores } } } }
    }
    const stores = root.__vue_app__.config.globalProperties.$pinia._s
    const store = stores.get('claude')
    const { terminal } = store.displayOf(store.stateOf(stores.get('projects').activeId).activeId)
    const { active } = terminal.buffer
    let text = ''
    for (let index = 0; index < active.length; index++) {
      text += `${active.getLine(index)?.translateToString(true) ?? ''}\n`
    }
    return { text, size: `${terminal.cols}x${terminal.rows}` }
  })
}

/** Opens a project and one session in it, which has the cursor. */
export async function openSession(claudes: Claudes, name = 'weather'): Promise<[string, FakeStart]> {
  const [folder = ''] = await claudes.openProjects(name)
  await pane(claudes.page).getByRole('button', { name: 'Sitzung starten' }).click()
  const [start] = await claudes.started(1)
  if (!start) throw new Error('no claude')
  await expect(input(claudes.page)).toBeFocused()
  return [folder, start]
}

export async function anotherSession(claudes: Claudes, count: number): Promise<FakeStart> {
  await addSession(claudes.page).click()
  const start = (await claudes.started(count)).at(-1)
  if (!start) throw new Error('no claude')
  await expect(input(claudes.page)).toBeFocused()
  return start
}

export { expect }
