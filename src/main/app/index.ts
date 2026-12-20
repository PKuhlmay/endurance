import type { App } from 'electron'
import { appChannels, type AppInfo } from '../../shared/app'
import type { Locale } from '../../shared/i18n'
import { mainLocale } from '../i18n'
import type { IpcRegistrar } from '../ipc/handle'

export function registerAppIpc(
  ipc: IpcRegistrar,
  app: Pick<App, 'getName' | 'getVersion'>,
  activeLocale: () => Locale = mainLocale,
): void {
  ipc.handle(appChannels.getInfo, [], (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
  }))
  // The UI asks once at the start; a change comes as the event `localeChanged`.
  ipc.handle(appChannels.locale, [], (): Locale => activeLocale())
}
