import { ipcRenderer } from 'electron'
import { projectChannels, type ProjectsApi } from '../shared/projects'

export const projectsBridge: ProjectsApi = {
  list: () => ipcRenderer.invoke(projectChannels.list),
  openDialog: () => ipcRenderer.invoke(projectChannels.openDialog),
  openPath: (path) => ipcRenderer.invoke(projectChannels.openPath, path),
  close: (id) => ipcRenderer.invoke(projectChannels.close, id),
}
