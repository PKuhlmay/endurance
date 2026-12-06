/** Interface of the "app" domain: facts about the running application. */
export const appChannels = {
  getInfo: 'app:get-info',
} as const

export interface AppInfo {
  name: string
  version: string
}

export interface AppApi {
  getInfo(): Promise<AppInfo>
}
