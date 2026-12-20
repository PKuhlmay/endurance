import { ipcRenderer } from 'electron'
import { stateChannels, type StateApi } from '../shared/state'

export const stateBridge: StateApi = {
  load: () => ipcRenderer.invoke(stateChannels.load),
  report: (session) => ipcRenderer.invoke(stateChannels.report, session),
  setRestoreOnStart: (restore) => ipcRenderer.invoke(stateChannels.setRestoreOnStart, restore),
  viewOf: (projectId) => ipcRenderer.invoke(stateChannels.viewOf, projectId),
}
