import type { Locale } from './i18n'

/** Interface of the "app" domain: facts about the running application. */
export const appChannels = {
  getInfo: 'app:get-info',
  locale: 'app:locale',
  /** Event: the language changed (IDE-125); the payload is the new `Locale`. */
  localeChanged: 'app:locale-changed',
} as const

export interface AppInfo {
  name: string
  version: string
}

export interface AppApi {
  /** The system the app runs on, as Node names it: `darwin`, `linux` or `win32`. */
  readonly platform: string
  getInfo(): Promise<AppInfo>
  /** The language the UI is written in right now. */
  locale(): Promise<Locale>
  /** Called whenever the user changes the language in the menu. Returns the way to unsubscribe. */
  onLocaleChanged(listener: (locale: Locale) => void): () => void
}
