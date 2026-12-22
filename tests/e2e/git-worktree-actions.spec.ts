// What the user can do with a worktree in the window "Zweige und Kopien": open it as a project,
// show it in the Finder, remove it, and make a new copy with a session. Git is the real one in
// temporary repositories; claude is the fake one. The Trash is a folder of the test, the Finder
// is a stand-in, and no question reaches a native dialog.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  expect,
  input,
  projectTab,
  test as claudeTest,
  type Claudes,
} from './claude-fixtures'
import { clickMenu } from './harness'
import { showInFileManager } from './platform'

const isolatedGit = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }

declare global {
  // In the main process of the app under test.
  var worktreeQuestions: { answer: number; asked: Electron.MessageBoxOptions[] }
  var shownInFinder: string[]
}

const trashOf = (claudes: { tempDir: string }): string => join(claudes.tempDir, 'trash')

const test = claudeTest.extend<{ ownTrash: undefined }>({
  launchVariables: { CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', ...isolatedGit },
  // For every test, so that none can reach the Trash of the user.
  ownTrash: [
    async ({ claudes }, use) => {
      mkdirSync(trashOf(claudes))
      const replaced = await claudes.app.evaluate(({ shell }, trash) => {
        const fs = process.getBuiltinModule('node:fs')
        let count = 0
        const stub = async (path: string): Promise<void> => {
          fs.renameSync(path, `${trash}/${++count}`)
        }
        shell.trashItem = stub
        return shell.trashItem === stub
      }, trashOf(claudes))
      expect(replaced, 'the Trash is the one of the test').toBe(true)
      await use(undefined)
    },
    { auto: true },
  ],
})

function git(cwd: string, ...args: string[]): string {
  const env = {
    ...process.env,
    ...isolatedGit,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim()
}

async function openRepository(claudes: Claudes, name = 'weather'): Promise<string> {
  const folder = claudes.createFolder(name)
  git(folder, 'init', '--quiet', '--initial-branch=main')
  writeFileSync(join(folder, 'readme.md'), 'Wetter\n')
  git(folder, 'add', '--all')
  git(folder, 'commit', '--quiet', '-m', 'one')
  await claudes.openProjects(name)
  return folder
}

/** From now on, the question about a copy gets this answer; the Finder is a stand-in. */
async function standIns(app: ElectronApplication, answer: number): Promise<void> {
  await app.evaluate(({ dialog }, response) => {
    globalThis.worktreeQuestions = { answer: response, asked: [] }
    globalThis.shownInFinder = []
    globalThis.testShowInFinder = (path) => globalThis.shownInFinder.push(path)
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions
      // The question about trusting a folder (IDE-130) keeps the answer of the test run.
      const trust = globalThis.trustStub.answer(options)
      if (trust !== undefined) return { response: trust, checkboxChecked: false }
      const about = options.message.startsWith('Kopie ')
      if (about) globalThis.worktreeQuestions.asked.push(options)
      return { response: about ? globalThis.worktreeQuestions.answer : 1, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  }, answer)
}

const setAnswer = (app: ElectronApplication, answer: number): Promise<void> =>
  app.evaluate((_, response) => {
    globalThis.worktreeQuestions.answer = response
  }, answer)
const questions = (app: ElectronApplication): Promise<Electron.MessageBoxOptions[]> =>
  app.evaluate(() => globalThis.worktreeQuestions.asked)
const shown = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => globalThis.shownInFinder)

const keepCopy = 0
const removeCopy = 1

const railButton = (page: Page): Locator => page.getByTestId('toggle-worktrees')
const windowOf = (page: Page): Locator => page.getByTestId('worktrees-window')
const rows = (page: Page): Locator => windowOf(page).getByTestId('worktree-row')
const rowOf = (page: Page, text: string): Locator => rows(page).filter({ hasText: text })
const remove = (page: Page): Locator => windowOf(page).getByTestId('worktree-remove')

test('makes a copy with a session from the window, and removes it once the session is over', async ({
  claudes,
}) => {
  const { page, app, errors } = claudes
  const weather = await openRepository(claudes)
  const copy = join(`${weather}-kopien`, 'charts')
  await standIns(app, keepCopy)

  await railButton(page).click()
  await windowOf(page).getByRole('button', { name: 'Anheften' }).click()
  await windowOf(page).getByTestId('new-copy').click()
  const form = windowOf(page).getByRole('form', { name: 'Neue Sitzung in eigener Kopie' })
  await expect(form).toContainText('weather-kopien/')
  await form.getByRole('textbox', { name: 'Name der Kopie' }).fill('charts')
  await form.getByRole('button', { name: 'Kopie anlegen und starten' }).click()

  // The session runs in the copy, and the window has the copy as a row.
  const [start] = await claudes.started(1)
  expect(start?.cwd).toBe(copy)
  await expect(form).toHaveCount(0)
  await expect(rowOf(page, 'charts')).toContainText('claude/charts')
  await expect(page.getByTestId('worktree-count')).toHaveText('1')

  // While the session works there, the copy cannot be removed, and the button says why.
  await rowOf(page, 'charts').click()
  await expect(remove(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('worktree-remove-reason')).toContainText(/Claude-Sitzung/)
  await expect(remove(page)).toHaveAccessibleDescription(/Claude-Sitzung/)
  await remove(page).click({ force: true })
  expect(await questions(app)).toEqual([])

  // The session ends and the copy stays, as the user answered.
  await input(page).focus()
  await clickMenu(app, 'close-file-tab')
  await expect.poll(async () => (await questions(app)).length).toBe(1)
  expect(existsSync(copy)).toBe(true)

  // Now it can be removed, with the same question.
  await expect(rowOf(page, 'charts')).not.toContainText('Claude arbeitet')
  await rowOf(page, 'charts').click()
  await expect(remove(page)).not.toHaveAttribute('aria-disabled', 'true')
  await remove(page).click()
  await expect.poll(async () => (await questions(app)).length).toBe(2)
  expect(existsSync(copy)).toBe(true)
  await setAnswer(app, removeCopy)
  await remove(page).click()

  await expect(rowOf(page, 'charts')).toHaveCount(0)
  await expect(page.getByTestId('worktree-count')).toHaveCount(0)
  expect(existsSync(copy)).toBe(false)
  expect(readdirSync(trashOf(claudes))).toHaveLength(1)
  expect(git(weather, 'worktree', 'list', '--porcelain')).not.toContain('charts')
  expect(git(weather, 'branch', '--format=%(refname:short)')).toBe('main')
  const asked = await questions(app)
  expect(asked.at(-1)).toMatchObject({ message: 'Kopie „charts“ entfernen?', defaultId: 0 })
  // What happened, in a neutral note: the folder is in the Trash, the merged branch is gone (IDE-194).
  await expect(page.getByTestId('worktree-action-message')).toContainText(
    'Kopie „charts“ liegt im Papierkorb. Zweig claude/charts ist gelöscht.',
  )
  expect(errors).toEqual([])
})

test('says that the branch of a removed copy stays when it has commits that are not merged (IDE-194)', async ({
  claudes,
}) => {
  const { page, app, errors } = claudes
  const weather = await openRepository(claudes)
  const copy = join(`${weather}-kopien`, 'charts')
  await standIns(app, keepCopy)

  await railButton(page).click()
  await windowOf(page).getByRole('button', { name: 'Anheften' }).click()
  await windowOf(page).getByTestId('new-copy').click()
  await windowOf(page).getByRole('textbox', { name: 'Name der Kopie' }).fill('charts')
  await page.keyboard.press('Enter')
  await claudes.started(1)
  writeFileSync(join(copy, 'work.txt'), 'work\n')
  git(copy, 'add', '--all')
  git(copy, 'commit', '--quiet', '-m', 'work')
  // The session ends, and the question that follows is answered with "keep".
  await input(page).focus()
  await clickMenu(app, 'close-file-tab')
  await expect.poll(async () => (await questions(app)).length).toBe(1)

  await setAnswer(app, removeCopy)
  await rowOf(page, 'charts').click()
  await remove(page).click()

  const note = page.getByTestId('worktree-action-message')
  await expect(note).toContainText('Kopie „charts“ liegt im Papierkorb. Zweig claude/charts bleibt.')
  // News, not a problem.
  await expect(note).toHaveAttribute('data-notice', 'information')
  expect(existsSync(copy)).toBe(false)
  expect(git(weather, 'branch', '--format=%(refname:short)').split('\n').sort()).toEqual([
    'claude/charts',
    'main',
  ])
  expect(errors).toEqual([])
})

test('does not offer to remove a locked copy, and says why', async ({ claudes }) => {
  const { page, app, errors } = claudes
  const weather = await openRepository(claudes)
  const copy = join(`${weather}-kopien`, 'charts')
  await standIns(app, keepCopy)
  await railButton(page).click()
  await windowOf(page).getByRole('button', { name: 'Anheften' }).click()
  await windowOf(page).getByTestId('new-copy').click()
  await windowOf(page).getByRole('textbox', { name: 'Name der Kopie' }).fill('charts')
  await page.keyboard.press('Enter')
  await claudes.started(1)
  await input(page).focus()
  await clickMenu(app, 'close-file-tab')
  await expect.poll(async () => (await questions(app)).length).toBe(1)

  git(weather, 'worktree', 'lock', copy)

  await expect(rowOf(page, 'charts')).toContainText('gesperrt')
  await rowOf(page, 'charts').click()
  await expect(remove(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('worktree-remove-reason')).toContainText(/gesperrt/)
  expect(existsSync(copy)).toBe(true)
  expect(errors).toEqual([])
})

test('opens a worktree as a project, shows it in the Finder, and offers no removal for strangers', async ({
  claudes,
}) => {
  const { page, app, errors, tempDir } = claudes
  const weather = await openRepository(claudes)
  const stranger = join(tempDir, 'copies', 'fix-login')
  git(weather, 'worktree', 'add', '--quiet', stranger, '-b', 'claude/fix-login')
  await standIns(app, keepCopy)

  await railButton(page).click()
  await expect(rows(page)).toHaveCount(2)

  // The project's own folder: shown, never opened a second time, never removed.
  await rowOf(page, 'Projektordner').click()
  await expect(windowOf(page).getByTestId('worktree-reveal')).toBeVisible()
  await expect(windowOf(page).getByTestId('worktree-open')).toHaveCount(0)
  await expect(remove(page)).toHaveCount(0)

  // A stranger: no removal, shown in the Finder.
  await rowOf(page, 'fix-login').click()
  await expect(remove(page)).toHaveCount(0)
  await windowOf(page).getByTestId('worktree-reveal').click()
  await expect.poll(() => shown(app)).toEqual([stranger])

  // The context menu has the same entries, by keyboard too.
  await rowOf(page, 'fix-login').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Aktionen für fix-login' })
  await expect(menu.getByRole('menuitem')).toHaveText(['Als Projekt öffnen', showInFileManager])
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(rowOf(page, 'fix-login')).toBeFocused()

  await rowOf(page, 'fix-login').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: showInFileManager }).click()
  await expect.poll(() => shown(app)).toEqual([stranger, stranger])

  // Open it: a project tab of its own, in front.
  await windowOf(page).getByTestId('worktree-open').click()
  await expect(projectTab(page, 'fix-login')).toBeVisible()
  await expect(projectTab(page, 'fix-login')).toHaveAttribute('aria-selected', 'true')
  expect(errors).toEqual([])
})
