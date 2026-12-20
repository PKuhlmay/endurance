import { ipcRenderer } from 'electron'
import { appChannels, type AppApi } from '../shared/app'
import { subscribe } from './subscribe'

export const appBridge: AppApi = {
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke(appChannels.getInfo),
  locale: () => ipcRenderer.invoke(appChannels.locale),
  onLocaleChanged: (listener) => subscribe(appChannels.localeChanged, listener),
  screenReader: () => ipcRenderer.invoke(appChannels.screenReader),
  onScreenReaderChanged: (listener) => subscribe(appChannels.screenReaderChanged, listener),
}
