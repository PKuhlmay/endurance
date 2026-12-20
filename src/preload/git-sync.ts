import { ipcRenderer } from 'electron'
import { gitSyncChannels, type GitSyncApi } from '../shared/git-sync'

export const gitSyncBridge: GitSyncApi = {
  push: (projectId, branch, createOnServer) =>
    ipcRenderer.invoke(gitSyncChannels.push, projectId, branch, createOnServer),
  pull: (projectId, branch) => ipcRenderer.invoke(gitSyncChannels.pull, projectId, branch),
  fetch: (projectId) => ipcRenderer.invoke(gitSyncChannels.fetch, projectId),
  cancelSync: (projectId) => ipcRenderer.invoke(gitSyncChannels.cancel, projectId),
}
