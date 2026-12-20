import type { Translated } from '../translation'
import type { update as german } from '../de/update'

/** English texts of the area "update". The same keys as the German file. */
export const update: Translated<typeof german> = {
  // Why "Install and restart" is not possible, and what went wrong (src/main/update)
  'update.installBlocked':
    'On Windows and Linux Endurance doesn’t install updates itself: the files are not signed. Download the new version from the download page.',
  'update.downloadedRestart': 'The update is downloaded. Quit Endurance and start it again to use it.',
  'update.restartCancelled': 'The restart was cancelled.',
  'update.checkFailed': 'Checking for updates failed: {reason}',
  'update.installFailed': 'The update couldn’t be installed: {reason}',

  // The answer of "Check for Updates…" when there is nothing to offer
  'update.upToDate': 'Endurance is up to date',
  'update.notInstalled': 'Updates are only available in the installed app.',
}
