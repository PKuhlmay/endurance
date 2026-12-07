/** Interface of the "app" domain: facts about the running application. */
export const appChannels = {
  getInfo: 'app:get-info',
} as const

export interface AppInfo {
  name: string
  version: string
}

export interface AppApi {
  /** The system the app runs on, as Node names it: `darwin`, `linux` or `win32`. */
  readonly platform: string
  getInfo(): Promise<AppInfo>
}
