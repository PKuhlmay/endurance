// Claude sessions in copies of their own, in the built app. Git is the real one, in temporary
// repositories and without the user's configuration. As in every spec, claude is the fake one.
// The Trash is a folder of the test, and no question reaches a native dialog.
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  addSession,
  expect,
  input,
  openSession,
  pane,
  projectTab,
  tab,
  tabs,
  test as claudeTest,
  type Claudes,
} from './claude-fixtures'
import { answerQuestions, clickMenu, launchApp, proceed } from './harness'

const isolatedGit = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }

declare global {
  // In the main process of the app under test.
  var copyQuestions: { answer: number; asked: Electron.MessageBoxOptions[] }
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

/** Opens a project that is a repository with one commit, which ignores `.env`. */
async function openRepository(claudes: Claudes, name = 'weather'): Promise<string> {
  const folder = claudes.createFolder(name)
  git(folder, 'init', '--quiet', '--initial-branch=main')
  writeFileSync(join(folder, '.gitignore'), '.env\n')
  writeFileSync(join(folder, 'readme.md'), 'Wetter\n')
  git(folder, 'add', '--all')
  git(folder, 'commit', '--quiet', '-m', 'one')
  await claudes.openProjects(name)
  return folder
}

const copyButton = (page: Page): Locator =>
  pane(page).getByRole('button', { name: 'Neue Sitzung in eigener Kopie' })
const form = (page: Page): Locator =>
  pane(page).getByRole('form', { name: 'Neue Sitzung in eigener Kopie' })
const copyName = (page: Page): Locator => form(page).getByRole('textbox', { name: 'Name der Kopie' })
const submit = (page: Page): Locator =>
  form(page).getByRole('button', { name: 'Kopie anlegen und starten' })
const copyBar = (page: Page): Locator => pane(page).getByTestId('session-copy')
const openCopy = (page: Page): Locator =>
  copyBar(page).getByRole('button', { name: 'Kopie als Projekt öffnen' })
const whereStatus = (page: Page): Locator => page.getByTestId('copy-status')
const copyNotice = (page: Page): Locator => pane(page).getByTestId('copy-notice')

/** A session in a new copy, which has the cursor. */
async function sessionInCopy(claudes: Claudes, name: string, count = 1): Promise<string> {
  const { page } = claudes
  await expect(copyButton(page)).toBeVisible()
  await copyButton(page).click()
  await copyName(page).fill(name)
  await submit(page).click()
  const start = (await claudes.started(count)).at(-1)
  await expect(input(page)).toBeFocused()
  return start?.cwd ?? ''
}

/** From now on, a question about a copy gets this answer; any other question: go ahead. */
async function answerCopyQuestions(app: ElectronApplication, answer: number): Promise<void> {
  await app.evaluate(({ dialog }, response) => {
    globalThis.copyQuestions = { answer: response, asked: [] }
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions
      // The question about trusting a folder (IDE-130) keeps the answer of the test run.
      const trust = globalThis.trustStub.answer(options)
      if (trust !== undefined) return { response: trust, checkboxChecked: false }
      const about = options.message.startsWith('Kopie ')
      if (about) globalThis.copyQuestions.asked.push(options)
      return { response: about ? globalThis.copyQuestions.answer : 1, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  }, answer)
}

const askedAboutCopies = (app: ElectronApplication): Promise<Electron.MessageBoxOptions[]> =>
  app.evaluate(() => globalThis.copyQuestions.asked)

const keepCopy = 0
const removeCopy = 1

/** Closes the session in front, as ⌘W does. */
const closeSession = async (claudes: Claudes): Promise<void> => {
  await input(claudes.page).focus()
  await clickMenu(claudes.app, 'close-file-tab')
}

test('starts a session in a copy of its own, and says where each session works', async ({
  claudes,
}) => {
  const { page, errors } = claudes
  const weather = await openRepository(claudes)
  const copy = join(`${weather}-kopien`, 'diagramme')

  await expect(copyButton(page)).toBeVisible()
  await copyButton(page).click()
  await expect(copyName(page)).toBeFocused()
  await expect(form(page)).toContainText('weather-kopien/')
  await expect(form(page)).toContainText('.env')
  await copyName(page).fill('diagramme')
  await page.keyboard.press('Enter')

  const [start] = await claudes.started(1)
  expect(start?.cwd).toBe(copy)
  expect(git(copy, 'symbolic-ref', '--short', 'HEAD')).toBe('claude/diagramme')
  await expect(form(page)).toHaveCount(0)
  await expect(input(page)).toBeFocused()
  await expect(copyBar(page)).toContainText('Eigene Kopie „diagramme“ · Zweig claude/diagramme')
  await expect(copyBar(page)).toContainText(
    'Claudes Änderungen liegen in der Kopie. Editor und Terminal bleiben im Projektordner: ' +
      'Öffne die Kopie als Projekt, um sie zu sehen und zu committen.',
  )
  await expect(whereStatus(page)).toHaveText(
    'Editor und Terminal: Projektordner · „Sitzung 1“ läuft in Kopie „diagramme“ (claude/diagramme)',
  )

  // "+" stays what it was: a session in the project folder, without a question.
  await addSession(page).click()
  const second = (await claudes.started(2)).at(-1)
  expect(second?.cwd).toBe(weather)
  await expect(tabs(page)).toHaveCount(2)
  await expect(copyBar(page)).toHaveCount(0)
  await expect(whereStatus(page)).toHaveCount(0)
  await tab(page, 'Sitzung 1').click()
  await expect(copyBar(page)).toBeVisible()
  await expect(whereStatus(page)).toBeVisible()
  expect(errors).toEqual([])
})

test('says why there is no copy, and lets the user try another name', async ({ claudes }) => {
  const { page, errors, tempDir } = claudes
  const weather = await openRepository(claudes)
  git(weather, 'branch', 'claude/taken')

  await expect(copyButton(page)).toBeVisible()
  await copyButton(page).click()
  await copyName(page).fill('../outside')
  await submit(page).click()
  await expect(form(page).getByTestId('copy-form-error')).toContainText('Der Name darf nur')
  await expect(copyName(page)).toHaveAttribute('aria-invalid', 'true')
  await copyName(page).fill('taken')
  await submit(page).click()
  await expect(form(page).getByTestId('copy-form-error')).toContainText(
    '„claude/taken“ gibt es schon',
  )
  expect(existsSync(`${weather}-kopien`)).toBe(false)
  expect(existsSync(join(tempDir, 'outside'))).toBe(false)
  await expect(tabs(page)).toHaveCount(0)

  // Escape gives up, and the cursor goes back to where it came from.
  await copyName(page).press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(copyButton(page)).toBeFocused()
  expect(errors).toEqual([])
})

test('says that a folder without Git has no copies', async ({ claudes }) => {
  const { page } = claudes
  const [plain = ''] = await claudes.openProjects('plain')

  await expect(pane(page).getByRole('button', { name: 'In eigener Kopie …' })).toBeVisible()
  await pane(page).getByRole('button', { name: 'In eigener Kopie …' }).click()
  await copyName(page).fill('charts')
  await submit(page).click()

  await expect(form(page).getByTestId('copy-form-error')).toContainText('kein Git-Repository')
  expect(existsSync(`${plain}-kopien`)).toBe(false)
})

test('closes the form with ⌘W, not the session behind it', async ({ claudes }) => {
  const { page, app } = claudes
  await openSession(claudes)
  await expect(copyButton(page)).toBeVisible()
  await copyButton(page).click()
  await expect(copyName(page)).toBeFocused()

  await clickMenu(app, 'close-file-tab')

  await expect(form(page)).toHaveCount(0)
  await expect(tabs(page)).toHaveCount(1)
})

test('shortens a long copy name in the status bar and keeps its right group whole (IDE-157)', async ({
  claudes,
}) => {
  const { app, page, errors } = claudes
  await openRepository(claudes)
  await sessionInCopy(claudes, 'c'.repeat(80))
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(960, 600)
  })

  const bar = page.getByTestId('area-status-bar')
  await expect(whereStatus(page)).toBeVisible()
  expect((await bar.boundingBox())?.width).toBe(960)

  // The long entry ends with "…" on one line.
  const shortened = await whereStatus(page).evaluate((element) => ({
    clipped: element.scrollWidth > element.clientWidth,
    height: element.getBoundingClientRect().height,
    lineHeight: parseFloat(getComputedStyle(element).lineHeight),
  }))
  expect(shortened.clipped).toBe(true)
  expect(shortened.height).toBeLessThan(shortened.lineHeight * 2)

  // Many entries on the left, as many windows and notices give them: eight more, each of a
  // width that cannot shrink. They stand beside the others, wherever the others are.
  await whereStatus(page).evaluate((element) => {
    for (let index = 0; index < 8; index += 1) {
      const filler = document.createElement('span')
      filler.dataset.testid = `filler-${index}`
      filler.textContent = 'x'.repeat(30)
      element.after(filler)
    }
  })

  // The right group stays whole and inside the bar; the left entries give way.
  const entries = await bar.evaluate((element) => {
    const edge = element.getBoundingClientRect().right
    return [...element.querySelectorAll<HTMLElement>('[data-testid]')].map((node) => ({
      id: node.dataset.testid ?? '',
      over: Math.round(node.getBoundingClientRect().right - edge),
      cut: node.scrollWidth > node.clientWidth + 1,
    }))
  })
  const usage = entries.find((entry) => entry.id === 'usage')
  expect(usage, 'the usage item is shown').toBeDefined()
  expect(usage?.over).toBeLessThanOrEqual(0)
  expect(usage?.cut).toBe(false)
  expect(errors).toEqual([])
})

test('opens the copy as a project of its own, which it still is after a restart', async ({
  claudes,
}) => {
  const { page, app, errors, tempDir, userData } = claudes
  const weather = await openRepository(claudes)
  const copy = await sessionInCopy(claudes, 'charts')
  writeFileSync(join(copy, 'only-in-copy.txt'), 'new\n')

  await openCopy(page).click()

  await expect(projectTab(page, 'charts')).toHaveAttribute('aria-selected', 'true')
  const own = 'Editor und Terminal: Kopie „charts“ von weather · Zweig claude/charts'
  await expect(whereStatus(page)).toHaveText(own)
  const files = page.getByRole('tree', { name: /^Dateien von / }).filter({ visible: true })
  await expect(files.getByRole('treeitem', { name: 'only-in-copy.txt' })).toBeVisible()
  // The original project keeps its folder, and says where its session works.
  await projectTab(page, 'weather').click()
  await expect(files.getByRole('treeitem', { name: 'readme.md' })).toBeVisible()
  await expect(files.getByRole('treeitem', { name: 'only-in-copy.txt' })).toHaveCount(0)
  await expect(whereStatus(page)).toContainText('Projektordner · „Sitzung 1“ läuft in Kopie')
  await projectTab(page, 'charts').click()
  // The branch is the one that is checked out now, also if somebody else switched.
  git(copy, 'switch', '--quiet', '-c', 'feature/other')
  await expect(whereStatus(page)).toContainText('Zweig feature/other')
  expect(errors).toEqual([])

  await answerQuestions(app, proceed)
  await app.close()
  const next = await launchApp(userData, join(tempDir, 'zsh'), {
    HOME: join(tempDir, 'home'),
    ...isolatedGit,
  })
  try {
    await expect(projectTab(next.page, 'charts')).toHaveAttribute('aria-selected', 'true')
    await expect(whereStatus(next.page)).toHaveText(
      'Editor und Terminal: Kopie „charts“ von weather · Zweig feature/other',
    )
    await projectTab(next.page, 'weather').click()
    await expect(copyBar(next.page)).toContainText('Eigene Kopie „charts“')
    const resumed = (await claudes.started(2)).at(-1)
    expect(resumed?.cwd).toBe(copy)
    expect(resumed?.args[0]).toBe('--resume')
    expect(weather).not.toBe(copy)
  } finally {
    await answerQuestions(next.app, proceed)
    await next.app.close()
  }
})

test('offers to merge the branch of a copy once its session has ended, and merges it (IDE-194)', async ({
  claudes,
}) => {
  const { page, errors } = claudes
  const weather = await openRepository(claudes)
  const copy = await sessionInCopy(claudes, 'charts')
  writeFileSync(join(copy, 'only-in-copy.txt'), 'new\n')
  git(copy, 'add', '--all')
  git(copy, 'commit', '--quiet', '-m', 'work of claude')
  const merge = copyBar(page).getByTestId('copy-merge')
  const later = copyBar(page).getByTestId('copy-merge-later')

  // While claude works there, nothing is offered.
  await expect(copyBar(page)).toBeVisible()
  await expect(merge).toHaveCount(0)

  // "!" makes the fake claude end, as `/exit` or a crash would.
  await page.keyboard.type('!')
  await expect(tabs(page)).toHaveText(['Sitzung 1 · beendet (Code 3)'])
  await expect(merge).toHaveText('Zweig claude/charts in main mergen')

  // The project is on another branch: no button, and a note instead.
  git(weather, 'switch', '--quiet', '-c', 'feature')
  await expect(later).toContainText('sobald main im Projekt ausgecheckt ist')
  await expect(merge).toHaveCount(0)
  git(weather, 'switch', '--quiet', 'main')
  await expect(merge).toBeVisible()
  expect(existsSync(join(weather, 'only-in-copy.txt'))).toBe(false)

  await merge.click()

  await expect(copyNotice(page)).toContainText('Der Zweig claude/charts ist in main gemergt.')
  await expect(merge).toHaveCount(0)
  await expect(later).toHaveCount(0)
  expect(readFileSync(join(weather, 'only-in-copy.txt'), 'utf8')).toBe('new\n')
  expect(git(weather, 'merge-base', '--is-ancestor', 'claude/charts', 'main')).toBe('')
  expect(errors).toEqual([])
})

test('keeps the copy unless the user says to remove it', async ({ claudes }) => {
  const { page, app, errors } = claudes
  const weather = await openRepository(claudes)
  const copy = await sessionInCopy(claudes, 'charts')
  writeFileSync(join(copy, '.env'), 'secret\n')
  await answerCopyQuestions(app, keepCopy)

  await closeSession(claudes)

  await expect(tabs(page)).toHaveCount(0)
  const [question] = await askedAboutCopies(app)
  expect(question).toMatchObject({
    message: 'Kopie „charts“ auch entfernen?',
    buttons: ['Kopie behalten', 'Mit diesen Dateien entfernen'],
    defaultId: 0,
    cancelId: 0,
  })
  expect(question?.detail).toContain('.env')
  expect(readFileSync(join(copy, '.env'), 'utf8')).toBe('secret\n')
  expect(git(weather, 'worktree', 'list')).toContain(copy)
  expect(readdirSync(trashOf(claudes))).toEqual([])
  expect(errors).toEqual([])
})

test('moves the copy to the Trash when the user says so', async ({ claudes }) => {
  const { page, app, errors } = claudes
  const weather = await openRepository(claudes)
  const copy = await sessionInCopy(claudes, 'charts')
  await answerCopyQuestions(app, removeCopy)

  await closeSession(claudes)

  await expect(tabs(page)).toHaveCount(0)
  expect(existsSync(copy)).toBe(false)
  expect(readdirSync(trashOf(claudes))).toHaveLength(1)
  expect(git(weather, 'branch', '--list', 'claude/*')).toBe('')
  expect(git(weather, 'worktree', 'list')).not.toContain(copy)
  await expect(copyNotice(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('keeps a copy that is open as a project, and says so', async ({ claudes }) => {
  const { page, app, errors } = claudes
  await openRepository(claudes)
  const copy = await sessionInCopy(claudes, 'charts')
  await openCopy(page).click()
  await expect(projectTab(page, 'charts')).toHaveAttribute('aria-selected', 'true')
  await projectTab(page, 'weather').click()
  await answerCopyQuestions(app, removeCopy)

  await closeSession(claudes)

  await expect(tabs(page)).toHaveCount(0)
  await expect(copyNotice(page)).toContainText('Die Kopie „charts“ bleibt')
  await expect(copyNotice(page)).toContainText('als Projekt-Tab offen')
  expect(await askedAboutCopies(app)).toEqual([])
  expect(existsSync(copy)).toBe(true)
  await copyNotice(page).getByRole('button', { name: 'Hinweis ausblenden' }).click()
  await expect(copyNotice(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('says that a session has lost its copy, and starts nothing elsewhere', async ({ claudes }) => {
  const { app, tempDir, userData } = claudes
  await openRepository(claudes)
  const copy = await sessionInCopy(claudes, 'charts')
  await answerQuestions(app, proceed)
  await app.close()
  rmSync(copy, { recursive: true })

  const next = await launchApp(userData, join(tempDir, 'zsh'), {
    HOME: join(tempDir, 'home'),
    ...isolatedGit,
  })
  try {
    const notice = pane(next.page).getByTestId('resume-notice')
    await expect(notice).toContainText(`ist nicht mehr da: ${copy}`)
    await expect(notice).toContainText('Das war eine eigene Kopie')
    await expect(notice).toContainText('arbeitet Claude direkt an deinen Dateien')
    await expect(notice.getByRole('button', { name: 'Im Projektordner neu beginnen' })).toBeVisible()
    await claudes.started(1)
  } finally {
    await answerQuestions(next.app, proceed)
    await next.app.close()
  }
})
