import { ipcRenderer } from 'electron'
import { appChannels, type AppApi } from '../shared/app'

export const appBridge: AppApi = {
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke(appChannels.getInfo),
}
