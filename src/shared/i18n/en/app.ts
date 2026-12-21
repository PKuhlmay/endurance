import type { Translated } from '../translation'
import type { app as german } from '../de/app'

/** English texts of the area "app". The same keys as the German file. */
export const app: Translated<typeof german> = {
  'app.info': '{name} · Version {version}',
  'app.info.failed': 'App information could not be loaded.',
  'app.update.title': 'Endurance {version} is available',
  'app.update.current': 'You have version {version}.',
  'app.update.whatsNew': 'What’s new',
  'app.update.notes': 'Release notes',
  'app.update.noNotes': 'There are no notes for this version.',
  'app.update.openPage': 'Open download page',
  'app.update.installing': 'Installing …',
  'app.update.loading': 'Downloading …',
  'app.update.loadingPercent': 'Downloading … {percent}%',
  'app.update.skip': 'Skip this version',
  'app.update.later': 'Later',
  'app.update.install': 'Install and restart',
  'app.update.ok': 'OK',
}
