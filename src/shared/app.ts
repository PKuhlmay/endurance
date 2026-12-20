import type { Locale } from './i18n'

/** Interface of the "app" domain: facts about the running application. */
export const appChannels = {
  getInfo: 'app:get-info',
  locale: 'app:locale',
  /** Event: the language changed (IDE-125); the payload is the new `Locale`. */
  localeChanged: 'app:locale-changed',
  screenReader: 'app:screen-reader',
  /** Event: the screen reader mode of the terminals changed (IDE-166); the payload is a boolean. */
  screenReaderChanged: 'app:screen-reader-changed',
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
  /**
   * Whether the terminals run in screen reader mode: the system reports a screen reader, or the
   * user chose it in the menu (IDE-166).
   */
  screenReader(): Promise<boolean>
  /** Called whenever that changes. Returns the way to unsubscribe. */
  onScreenReaderChanged(listener: (on: boolean) => void): () => void
}
