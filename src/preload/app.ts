import { ipcRenderer } from 'electron'
import { appChannels, type AppApi } from '../shared/app'

export const appBridge: AppApi = {
  getInfo: () => ipcRenderer.invoke(appChannels.getInfo),
}
