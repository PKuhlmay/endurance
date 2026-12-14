import { ipcRenderer } from 'electron'
import { updateChannels, type UpdateApi } from '../shared/update'
import { subscribe } from './subscribe'

export const updateBridge: UpdateApi = {
  getState: () => ipcRenderer.invoke(updateChannels.getState),
  onChanged: (listener) => subscribe(updateChannels.changed, listener),
  install: () => ipcRenderer.send(updateChannels.install),
  dismiss: () => ipcRenderer.send(updateChannels.dismiss),
  skip: () => ipcRenderer.send(updateChannels.skip),
  openReleasePage: () => ipcRenderer.send(updateChannels.openReleasePage),
}
