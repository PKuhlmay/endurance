import { ipcRenderer } from 'electron'
import { filesChannels, type FilesApi } from '../shared/files'
import { subscribe } from './subscribe'

export const filesBridge: FilesApi = {
  list: (projectId, folder) => ipcRenderer.invoke(filesChannels.list, projectId, folder),
  release: (projectId, folder) => ipcRenderer.invoke(filesChannels.release, projectId, folder),
  create: (projectId, folder, name, kind) =>
    ipcRenderer.invoke(filesChannels.create, projectId, folder, name, kind),
  rename: (projectId, path, name) =>
    ipcRenderer.invoke(filesChannels.rename, projectId, path, name),
  trash: (projectId, path, unsaved) =>
    ipcRenderer.invoke(filesChannels.trash, projectId, path, unsaved),
  reveal: (projectId, path) => ipcRenderer.invoke(filesChannels.reveal, projectId, path),
  copyPath: (projectId, path, kind) =>
    ipcRenderer.invoke(filesChannels.copyPath, projectId, path, kind),
  openInBrowser: (projectId, path) =>
    ipcRenderer.invoke(filesChannels.openInBrowser, projectId, path),
  onChanged: (listener) => subscribe(filesChannels.changed, listener),
}
