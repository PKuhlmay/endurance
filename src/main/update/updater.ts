// electron-updater behind the updater's flow (IDE-188): what `controller.ts` needs as `check`. It
// reads the GitHub releases of the public repository: the release that GitHub calls the latest
// has a `latest*.yml` next to the installers (scripts/update-feed.mts writes them), which names
// the file to download with its checksum. Nothing in here runs in an app that is not installed.
import { autoUpdater, type AppUpdater } from 'electron-updater'
import { currentPlatform } from '../platform'
import type { AvailableUpdate } from './controller'
import { releaseFeed, releaseNotesText, updatesCanReplaceThemselves } from './rules'

let configured: AppUpdater | null = null

function updater(): AppUpdater {
  if (configured !== null) return configured
  // The feed is set here, so the app needs no `app-update.yml` next to it.
  autoUpdater.setFeedURL({ provider: 'github', ...releaseFeed })
  // The user decides, in the dialog: nothing is downloaded or installed on its own.
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = false
  // The releases carry no blockmaps and no web installer.
  autoUpdater.disableDifferentialDownload = true
  autoUpdater.disableWebInstaller = true
  // A Linux app that is not an AppImage cannot install an update, but it can still tell that
  // there is one; electron-updater would answer "nothing" for it without this.
  if (currentPlatform() === 'linux' && !updatesCanReplaceThemselves('linux', process.env)) {
    autoUpdater.forceDevUpdateConfig = true
  }
  // An emitted `error` without a listener would throw; the callers get the rejection as well.
  autoUpdater.on('error', (error) => console.error('Updater:', error))
  configured = autoUpdater
  return autoUpdater
}

/**
 * Asks the releases whether there is a newer version than the one that runs. `onRestartFailed`
 * is called if the install did not end the app: the question before the restart has to be
 * taken back then.
 */
export function createReleaseChecker(onRestartFailed: () => void): () => Promise<AvailableUpdate | null> {
  return async () => {
    const updates = updater()
    const result = await updates.checkForUpdates()
    // `null`: electron-updater is off here; `isUpdateAvailable`: the feed has a newer version.
    if (result === null || !result.isUpdateAvailable) return null
    return {
      version: result.updateInfo.version,
      notes: releaseNotesText(result.updateInfo.releaseNotes),
      download: async (onProgress) => {
        const report = (info: { total: number; transferred: number }): void =>
          onProgress(info.total > 0 ? Math.min(1, info.transferred / info.total) : null)
        updates.on('download-progress', report)
        try {
          await updates.downloadUpdate(result.cancellationToken)
        } finally {
          updates.off('download-progress', report)
        }
      },
      install: () =>
        new Promise<void>((_resolve, reject) => {
          // On success the app quits and this never settles. On a Mac, Squirrel reports a bad
          // signature a moment after the call, as an `error` event.
          const failed = (error: Error): void => {
            updates.off('error', failed)
            onRestartFailed()
            reject(error)
          }
          updates.on('error', failed)
          // Silent, and start Endurance again afterwards (a Mac always does).
          updates.quitAndInstall(true, true)
        }),
    }
  }
}
