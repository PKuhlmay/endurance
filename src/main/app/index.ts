import type { App } from 'electron'
import { appChannels, type AppInfo } from '../../shared/app'
import type { IpcRegistrar } from '../ipc/handle'

export function registerAppIpc(ipc: IpcRegistrar, app: Pick<App, 'getName' | 'getVersion'>): void {
  ipc.handle(appChannels.getInfo, [], (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
  }))
}
