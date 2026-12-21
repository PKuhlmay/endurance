import {
  _electron,
  expect,
  test as base,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { agentElectron } from './agent-electron'

const appRoot = resolve(__dirname, '../..')

export interface Endurance {
  app: ElectronApplication
  page: Page
  /** This test's own folder, removed afterwards. */
  tempDir: string
  /** The data folder passed as ENDURANCE_USER_DATA. */
  userData: string
  /** Page errors and console errors since the window opened. */
  errors: string[]
  /** Creates an empty project folder in tempDir and returns its path. */
  createFolder(name: string): string
  /**
   * Sets what the user "chooses" in the folder dialogs from now on; an empty list cancels. The
   * native dialog never shows in a test: the test replaces it in the main process.
   */
  chooseInDialog(folders: string[]): Promise<void>
  /** The options of every folder dialog the app has asked for. */
  dialogRequests(): Promise<Electron.OpenDialogOptions[]>
  /**
   * What the user answers from now on to "Diesem Ordner vertrauen?" (IDE-130). A test run says
   * yes to every folder; a spec about the restricted state says no first.
   */
  trustFolders(trust: boolean): Promise<void>
  /** The details of every question about trusting a folder: the folder is in them. */
  trustQuestions(): Promise<string[]>
  /**
   * Opens folders the way the user does: through "Ordner öffnen …" or "+". Takes names, which
   * become folders in tempDir. Returns their paths.
   */
  openProjects(...names: string[]): Promise<string[]>
}

declare global {
  // In the main process of the app under test.
  var dialogStub: { folders: string[]; requests: Electron.OpenDialogOptions[] }
  /**
   * The question whether to trust a folder (IDE-130), told apart by its message. A test run
   * trusts every folder, unless the test says otherwise (`Endurance.trustFolders`).
   * Returns the button to press, or undefined for any other question.
   */
  var trustStub: {
    trust: boolean
    asked: string[]
    answer(options: Electron.MessageBoxOptions): number | undefined
  }
}

/**
 * No native dialog may ever show in a test. A spec that expects another question replaces its
 * stub; one that nobody expects is answered with "cancel", and unsaved text is discarded so
 * that the app can close.
 */
async function stubDialog(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    globalThis.trustStub = {
      trust: true,
      asked: [],
      answer(options) {
        if (!options.message?.startsWith('Diesem Ordner vertrauen')) return undefined
        this.asked.push(options.detail ?? '')
        // The buttons are "Vertrauen" and "Nicht vertrauen".
        return this.trust ? 0 : 1
      },
    }
    dialog.showMessageBoxSync = (() => 1) as typeof dialog.showMessageBoxSync
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions
      const trust = globalThis.trustStub.answer(options)
      if (trust !== undefined) return { response: trust, checkboxChecked: false }
      // On Windows the question before the window closes comes this way (IDE-154): go ahead, or
      // the app would never end after a test that leaves unsaved text.
      if (options.message === 'Endurance beenden?') return { response: 1, checkboxChecked: false }
      const { cancelId = 0 } = options
      return { response: cancelId, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
    dialog.showSaveDialog = (async () => ({
      canceled: true,
      filePath: '',
    })) as typeof dialog.showSaveDialog
    globalThis.dialogStub = { folders: [], requests: [] }
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      globalThis.dialogStub.requests.push(args.at(-1) as Electron.OpenDialogOptions)
      const filePaths = [...globalThis.dialogStub.folders]
      return { canceled: filePaths.length === 0, filePaths }
    }) as typeof dialog.showOpenDialog
  })
}

function launchEnv(overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    // A running `pnpm dev` must not redirect the built app to its dev server.
    if (value !== undefined && name !== 'ELECTRON_RENDERER_URL') env[name] = value
  }
  return { ...env, ...overrides }
}

/**
 * Starts the built app on this data folder, unseen: `ENDURANCE_TEST_HIDDEN` keeps its window
 * off the screen (main/window/test-run.ts), and the agent copy of Electron keeps it out of the
 * Dock. Every launch of a test goes through here.
 */
export async function launchApp(
  userData: string,
  zdotdir: string,
  variables: Record<string, string> = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({
    executablePath: agentElectron(),
    args: [appRoot],
    env: launchEnv({
      ...variables,
      ENDURANCE_USER_DATA: userData,
      ENDURANCE_TEST_HIDDEN: '1',
      ZDOTDIR: zdotdir,
    }),
  })
  const page = await app.firstWindow()
  await stubDialog(app)
  return { app, page }
}

/**
 * What has to be in place before the app starts, because it asks the login shell for the
 * environment right away. A spec sets these with `test.use`.
 */
export interface LaunchOptions {
  /** The content of the test's .zshrc. */
  zshrc: string
  /** Variables of whatever launches the app. */
  launchVariables: Record<string, string>
  /** Gives the app an empty home folder in tempDir, so that nothing in the real one is found. */
  ownHome: boolean
}

/** The built app, one instance per test, with its own data folder. */
export const test = base.extend<LaunchOptions & { endurance: Endurance }>({
  zshrc: ['', { option: true }],
  launchVariables: [{}, { option: true }],
  ownHome: [false, { option: true }],

  endurance: async ({ zshrc, launchVariables, ownHome }, use, testInfo) => {
    // A Windows runner names its temp folder in the short form (RUNNER~1), which only the native
    // call writes out as the app sees it.
    const real = process.platform === 'win32' ? realpathSync.native : realpathSync
    const tempDir = real(mkdtempSync(join(tmpdir(), 'endurance-e2e-')))
    const userData = join(tempDir, 'user-data')
    // The app asks a login shell for the environment. An empty ZDOTDIR keeps the real user
    // profile out of the tests.
    const zdotdir = join(tempDir, 'zsh')
    mkdirSync(zdotdir)
    // Ubuntu's /etc/zsh/zshrc runs compinit before this .zshrc, and on a runner it stops to ask about
    // insecure folders. This variable is what that file looks at.
    writeFileSync(join(zdotdir, '.zshenv'), 'skip_global_compinit=1\n')
    writeFileSync(join(zdotdir, '.zshrc'), zshrc)
    const home = join(tempDir, 'home')
    if (ownHome) mkdirSync(home)

    let app: ElectronApplication | undefined
    /** What the main process prints: with it a failure on a CI runner tells its reason. */
    const printed: string[] = []
    try {
      const launched = await launchApp(userData, zdotdir, {
        ...launchVariables,
        ...(ownHome ? { HOME: home } : {}),
      })
      app = launched.app
      const { page } = launched
      for (const stream of [app.process().stdout, app.process().stderr]) {
        stream?.on('data', (chunk: Buffer) => printed.push(chunk.toString()))
      }
      // In CI a failed test is run once more, and that run is traced (the report keeps the trace).
      if (testInfo.retry > 0) {
        await app.context().tracing.start({ screenshots: true, snapshots: true })
      }
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
      const running = app

      const createFolder = (name: string): string => {
        const folder = join(tempDir, 'projects', name)
        mkdirSync(folder, { recursive: true })
        return folder
      }
      const chooseInDialog = (folders: string[]): Promise<void> =>
        running.evaluate((_electron, chosen) => {
          globalThis.dialogStub.folders = chosen
        }, folders)
      const openProjects = async (...names: string[]): Promise<string[]> => {
        const folders = names.map(createFolder)
        await chooseInDialog(folders)
        const open = page
          .getByRole('button', { name: 'Ordner öffnen …' })
          .or(page.getByRole('button', { name: 'Weiteres Projekt öffnen' }))
        await open.click()
        for (const name of names) {
          await expect(page.getByRole('tab', { name, exact: true })).toBeVisible()
        }
        return folders
      }

      await use({
        app,
        page,
        tempDir,
        userData,
        errors,
        createFolder,
        chooseInDialog,
        dialogRequests: () => running.evaluate(() => globalThis.dialogStub.requests),
        trustFolders: (trust) =>
          running.evaluate((_electron, answer) => {
            globalThis.trustStub.trust = answer
          }, trust),
        trustQuestions: () => running.evaluate(() => globalThis.trustStub.asked),
        openProjects,
      })
    } finally {
      if (testInfo.status !== testInfo.expectedStatus && printed.length > 0) {
        await testInfo.attach('main process', { body: printed.join(''), contentType: 'text/plain' })
      }
      if (app && testInfo.retry > 0) {
        const failed = testInfo.status !== testInfo.expectedStatus
        await app
          .context()
          .tracing.stop(failed ? { path: testInfo.outputPath('trace.zip') } : undefined)
          .catch(() => undefined)
      }
      await app?.close()
      // Windows keeps a folder while a program that just ended still holds it.
      rmSync(tempDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
    }
  },
})

declare global {
  // In the main process of the app under test.
  var questionStub: { response: number; asked: Electron.MessageBoxOptions[] } | undefined
}

/** The answers to a question before something ends: keep it, or go ahead. */
export const keep = 0
export const proceed = 1

/** Replaces the questions of the main process: records them, and answers as told. */
export async function answerQuestions(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    const stub = (globalThis.questionStub ??= { response: 0, asked: [] })
    stub.response = answer
    const record = (args: unknown[]): void => {
      stub.asked.push(args.at(-1) as Electron.MessageBoxOptions)
    }
    dialog.showMessageBox = (async (...args: unknown[]) => {
      // The question about trusting a folder is not one of the questions of the test.
      const trust = globalThis.trustStub?.answer(args.at(-1) as Electron.MessageBoxOptions)
      if (trust !== undefined) return { response: trust, checkboxChecked: false }
      record(args)
      return { response: stub.response, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
    dialog.showMessageBoxSync = ((...args: unknown[]) => {
      record(args)
      return stub.response
    }) as typeof dialog.showMessageBoxSync
  }, response)
}

/** What has been asked since `answerQuestions`: message and detail. */
export const questions = (app: ElectronApplication): Promise<[string, string][]> =>
  app.evaluate(() =>
    (globalThis.questionStub?.asked ?? []).map(
      ({ message, detail }): [string, string] => [message, detail ?? ''],
    ),
  )

/** The menu's accelerators do not react to Playwright's keys, so the item is clicked. */
export const clickMenu = (app: ElectronApplication, id: string): Promise<void> =>
  app.evaluate(({ Menu, BrowserWindow }, item) => {
    const window = BrowserWindow.getAllWindows()[0]
    Menu.getApplicationMenu()?.getMenuItemById(item)?.click(undefined, window)
  }, id)

export { expect }
