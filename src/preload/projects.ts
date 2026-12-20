import { ipcRenderer } from 'electron'
import { projectChannels, type Project, type ProjectsApi } from '../shared/projects'
import { subscribe } from './subscribe'

export const projectsBridge: ProjectsApi = {
  list: () => ipcRenderer.invoke(projectChannels.list),
  openDialog: () => ipcRenderer.invoke(projectChannels.openDialog),
  openPath: (path) => ipcRenderer.invoke(projectChannels.openPath, path),
  close: (id) => ipcRenderer.invoke(projectChannels.close, id),
  askTrust: (id) => ipcRenderer.invoke(projectChannels.askTrust, id),
  onTrustChanged: (listener) => subscribe<Project>(projectChannels.trustChanged, listener),
}
