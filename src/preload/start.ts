import { ipcRenderer } from 'electron'
import { startChannels, type StartApi } from '../shared/start'
import { subscribe } from './subscribe'

export const startBridge: StartApi = {
  listRecent: () => ipcRenderer.invoke(startChannels.listRecent),
  recentBranches: () => ipcRenderer.invoke(startChannels.recentBranches),
  removeRecent: (root) => ipcRenderer.invoke(startChannels.removeRecent, root),
  chooseCloneFolder: () => ipcRenderer.invoke(startChannels.chooseCloneFolder),
  clone: (address, folderName) => ipcRenderer.invoke(startChannels.clone, address, folderName),
  cancelClone: () => ipcRenderer.invoke(startChannels.cancelClone),
  createProject: () => ipcRenderer.invoke(startChannels.createProject),
  onCloneProgress: (listener) => subscribe(startChannels.cloneProgress, listener),
}
