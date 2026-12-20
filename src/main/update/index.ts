import { app, shell } from 'electron'
import { join } from 'node:path'
import { updateChannels } from '../../shared/update'
import type { MainContext } from '../domain'
import { externalOpener } from '../files/system'
import { currentPlatform } from '../platform'
import { cancelRestartForUpdate, confirmRestartForUpdate, type TerminalHost } from '../terminal'
import { isHiddenTestRun } from '../window/test-run'
import { createUpdater, type Updater } from './controller'
import { installBlock, releasesUrl, updatesCanReplaceThemselves } from './rules'
import { readUpdateSettings, saveUpdateSettings } from './settings'
import { createReleaseChecker } from './updater'

/** The automatic check waits this long after the start, so that it does not compete with the window coming up. */
const startDelayMs = 5000

/**
 * The app looks for a new version of itself and installs it (IDE-188). Returns what the menu
 * needs: "Nach Updates suchen…" and the switch for the automatic check. Only an installed app
 * contacts GitHub; the unpackaged app of `pnpm dev` and of the tests never does.
 */
export function registerUpdateIpc(
  { ipc, send, window }: MainContext,
  terminals: TerminalHost,
  restoresOnStart: () => boolean,
): Updater {
  const file = join(app.getPath('userData'), 'update.json')
  const openExternal = externalOpener(isHiddenTestRun(app, process.env), (url) => shell.openExternal(url))
  const updater = createUpdater({
    enabled: app.isPackaged,
    currentVersion: app.getVersion(),
    blockReason: installBlock(updatesCanReplaceThemselves(currentPlatform(), process.env)),
    check: createReleaseChecker(cancelRestartForUpdate),
    confirmRestart: () => {
      const main = window()
      return main !== null && confirmRestartForUpdate(main, terminals, restoresOnStart)
    },
    now: () => Date.now(),
    settings: readUpdateSettings(file),
    saveSettings: (settings) => saveUpdateSettings(file, settings),
    publish: (state) => send(updateChannels.changed, state),
  })

  ipc.handle(updateChannels.getState, [], () => updater.state())
  ipc.on(updateChannels.install, [], () => void updater.install())
  ipc.on(updateChannels.dismiss, [], () => updater.dismiss())
  ipc.on(updateChannels.skip, [], () => updater.skip())
  ipc.on(updateChannels.openReleasePage, [], () => {
    openExternal(releasesUrl).catch((error: unknown) => console.error(error))
  })

  // `unref`: the timer alone does not keep the app from quitting.
  setTimeout(() => void updater.startCheck(), startDelayMs).unref()
  return updater
}
