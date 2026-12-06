import { ipcRenderer } from 'electron'
import { gitMarkersChannels } from '../shared/git-markers'
import type { GitMarkersApi } from '../shared/git-markers'

export const gitMarkersBridge: GitMarkersApi = {
  committedText: (projectId, path, originalPath) =>
    ipcRenderer.invoke(gitMarkersChannels.committedText, projectId, path, originalPath),
}
