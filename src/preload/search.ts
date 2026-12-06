import { ipcRenderer } from 'electron'
import { searchChannels, type SearchApi } from '../shared/search'

export const searchBridge: SearchApi = {
  listFiles: (projectId) => ipcRenderer.invoke(searchChannels.listFiles, projectId),
  searchContent: (projectId, query) =>
    ipcRenderer.invoke(searchChannels.searchContent, projectId, query),
  cancel: (projectId, kind) => ipcRenderer.invoke(searchChannels.cancel, projectId, kind),
}
