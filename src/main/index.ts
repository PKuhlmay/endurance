import { app, BrowserWindow, ipcMain, Menu, nativeTheme, session as electronSession } from 'electron'
import { join } from 'node:path'
import { appChannels } from '../shared/app'
import { editorChannels } from '../shared/editor'
import { gitBlameChannels, isBlameMenuState, type BlameMenuState } from '../shared/git-blame'
import { resolveLocale, type LanguageChoice } from '../shared/i18n/choice'
import { menuChannels } from '../shared/menu'
import { applicationMenuTemplate } from './editor/menu'
import { askBeforeDiscarding } from './editor/unload'
import { cancelUserEnvironment, getUserEnvironment } from './environment'
import { mainLocale, setMainLocale } from './i18n'
import { createIpcRegistrar } from './ipc/handle'
import { currentPlatform } from './platform'
import { createEventSender } from './ipc/send'
import { isTrustedSender } from './ipc/sender'
import { createProjectRegistry } from './projects/registry'
import { createProjectTrust, rootsOfSavedProjects } from './projects/trust'
import { registerDomains } from './register-domains'
import { openSavedWindow, openSession } from './state'
import { cancelRestartForUpdate, reloadWindow } from './terminal'
import { bringToFront, claimDataFolder } from './single-instance'
import { useDataFolder } from './user-data'
import { readAppearance, saveAppearance, windowBackground, type Appearance } from './window/appearance'
import { applyPolicyToDevServer, registerAppScheme, serveApp } from './window/app-scheme'
import { readLanguageChoice, saveLanguageChoice, systemLanguagesOf } from './window/language-choice'
import { refusedSwitch } from './window/launch-switches'
import { createMainWindow } from './window/main-window'
import { registerTextMenu } from './window/text-menu'
import {
  readScreenReaderChoice,
  saveScreenReaderChoice,
  screenReaderChoiceFor,
  screenReaderMode,
} from './window/screen-reader'
import { isSamePage, pageUrl } from './window/page-url'
import { hardenWebContents, restrictPermissions } from './window/security'
import { isHiddenTestRun } from './window/test-run'

// First of all, before a window, a data folder or a second instance: an installed app that was
// started with a switch that lets another program drive it or run code in it ends here (IDE-140).
// Only the Playwright tests and `pnpm dev`, which are not packaged, may use them.
const refused = refusedSwitch(process.argv, app.isPackaged, process.platform)
if (refused !== null) {
  console.error(`Endurance does not start with ${refused}.`)
  process.exit(1)
}

// Has to happen before the app is ready, or Chromium already uses the default folder.
useDataFolder(app, process.env)
// Before the app is ready too, or the Dock shows it for a moment. It cannot become the active
// app this way.
const hiddenTestRun = isHiddenTestRun(app, process.env)
// A second start on the same data folder ends here and brings this window forward (IDE-142). A
// test run keeps its window out of sight, so it only counts the event.
claimDataFolder(app, () => {
  if (!hiddenTestRun) bringToFront(mainWindow)
})
// Only a Mac has the activation policy; elsewhere the unseen window is all there is to it.
if (hiddenTestRun && currentPlatform() === 'darwin') app.setActivationPolicy('prohibited')

// The login shell takes 0.3 to 2 seconds, and the first git status and the first terminal wait for
// it. Asked for here, it starts the moment the app is ready, before the page is served, the menu
// built and the window opened (IDE-187); it waits for the app itself, which knows the locale.
void getUserEnvironment()

const preload = join(__dirname, '../preload/index.js')
const rendererFolder = join(__dirname, '../renderer')
const devServerUrl = process.env.ELECTRON_RENDERER_URL
const page = pageUrl(devServerUrl, app.isPackaged)
const usesDevServer = page === devServerUrl
// Before the app is ready, or the page cannot be served from it (IDE-136).
registerAppScheme()

let mainWindow: BrowserWindow | null = null

// Applies to every page the app ever creates. Only the Vite dev server may reload itself.
app.on('web-contents-created', (_event, contents) => {
  hardenWebContents(contents, (url) => usesDevServer && isSamePage(url, page))
})

// Light or dark: what the menu chose, else the system. A test run is light, so that what the
// tests measure does not depend on the system the machine is set to.
const appearanceFile = join(app.getPath('userData'), 'appearance.json')
const appearance: Appearance = readAppearance(appearanceFile) ?? (hiddenTestRun ? 'light' : 'system')
nativeTheme.themeSource = appearance
nativeTheme.on('updated', () => {
  mainWindow?.setBackgroundColor(windowBackground(nativeTheme.shouldUseDarkColors))
})

// The language: what the menu chose, else the system's. A test run is German, so that the texts
// the tests look for do not depend on the system the machine is set to. The menu, the dialogs and
// the UI follow `mainLocale()`; it is set when the app is ready, which is when Electron knows the
// system's languages.
const languageFile = join(app.getPath('userData'), 'language.json')
let languageChoice: LanguageChoice = readLanguageChoice(languageFile) ?? (hiddenTestRun ? 'de' : 'system')

function applyLanguage(): void {
  setMainLocale(resolveLocale(languageChoice, systemLanguagesOf(app)))
}

// The screen reader mode of the terminals (IDE-166): what the menu chose, else whether the system
// reports a screen reader. A test run reports none, so that the terminals look as they do.
const screenReaderFile = join(app.getPath('userData'), 'screen-reader.json')
let screenReaderChoice: boolean | null = readScreenReaderChoice(screenReaderFile)
/** Whether the system reports one; known once the app is ready, and told by an event after. */
let systemScreenReader = false
const screenReaderOn = (): boolean => screenReaderMode(screenReaderChoice, systemScreenReader)

const send = createEventSender(() => mainWindow?.webContents ?? null, page)

// The folders that the user knew before there was trust count as trusted once (IDE-130): their
// code has run in this app already.
const dataFolder = app.getPath('userData')
const projects = createProjectRegistry(
  createProjectTrust(join(dataFolder, 'trusted-folders.json'), () => [
    ...rootsOfSavedProjects(join(dataFolder, 'recent-projects.json')),
    ...rootsOfSavedProjects(join(dataFolder, 'state.json')),
  ]),
  { dataFolder },
)

function screenReaderChanged(): void {
  buildMenu()
  send(appChannels.screenReaderChanged, screenReaderOn())
}
// Only a Mac and Windows tell. A choice of the menu stands over what the system reports.
app.on('accessibility-support-changed', (_event, enabled) => {
  systemScreenReader = enabled
  if (screenReaderChoice === null) screenReaderChanged()
})

const session = openSession(app.getPath('userData'), projects)

const ipc = createIpcRegistrar(ipcMain, (event) =>
  isTrustedSender(event, mainWindow?.webContents ?? null, page),
)
const { terminals, updates } = registerDomains(
  {
    ipc,
    send,
    projects,
    window: () => mainWindow,
  },
  session,
)

// The menu is built again when the item for the blame column changes, because Electron does not
// pass on a new label of an item that is in the menu already.
let currentAppearance = appearance
let blameMenu: BlameMenuState = { available: false, shown: false }
let menuBuilt = false

function buildMenu(): void {
  menuBuilt = true
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      applicationMenuTemplate(
        () => send(editorChannels.closeTab, null),
        (ignoreCache) => {
          if (mainWindow) reloadWindow(mainWindow, terminals, ignoreCache)
        },
        {
          current: currentAppearance,
          choose: (choice) => {
            currentAppearance = choice
            nativeTheme.themeSource = choice
            saveAppearance(appearanceFile, choice)
          },
        },
        { state: blameMenu, toggle: () => send(gitBlameChannels.toggle, null) },
        currentPlatform(),
        {
          auto: updates.auto(),
          check: () => void updates.checkNow(),
          setAuto: (on) => {
            updates.setAuto(on)
            buildMenu()
          },
        },
        {
          current: languageChoice,
          choose: (choice) => {
            languageChoice = choice
            saveLanguageChoice(languageFile, choice)
            applyLanguage()
            // The menu was written in the old language; the UI hears it as an event.
            buildMenu()
            send(appChannels.localeChanged, mainLocale())
          },
        },
        {
          on: screenReaderOn(),
          choose: (on) => {
            screenReaderChoice = screenReaderChoiceFor(on, systemScreenReader)
            saveScreenReaderChoice(screenReaderFile, screenReaderChoice)
            screenReaderChanged()
          },
        },
        !app.isPackaged,
        (command) => send(menuChannels.command, command),
      ),
    ),
  )
}

registerTextMenu(ipc, () => mainWindow)

ipc.handle(appChannels.screenReader, [], (): boolean => screenReaderOn())

ipc.handle(
  gitBlameChannels.menu,
  [isBlameMenuState],
  (state) => {
    if (state.available === blameMenu.available && state.shown === blameMenu.shown) return
    blameMenu = state
    if (menuBuilt) buildMenu()
  },
)

void app.whenReady().then(() => {
  systemScreenReader = !hiddenTestRun && app.isAccessibilitySupportEnabled()
  // The page is served by the app itself, and may ask the system for next to nothing.
  if (usesDevServer && devServerUrl) applyPolicyToDevServer(electronSession.defaultSession, devServerUrl)
  else serveApp(electronSession.defaultSession, rendererFolder)
  restrictPermissions(electronSession.defaultSession, page)
  applyLanguage()
  buildMenu()
  mainWindow = openSavedWindow(session, hiddenTestRun, (placement) =>
    createMainWindow(preload, page, hiddenTestRun, placement),
  )
  // A restart for an update that the user called off, by keeping the unsaved text, did not happen.
  askBeforeDiscarding(mainWindow, () => {
    cancelRestartForUpdate()
    updates.restartAborted()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', cancelUserEnvironment)
