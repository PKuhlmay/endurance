import { ipcRenderer } from 'electron'
import { gitDiscardChannels, type GitDiscardApi } from '../shared/git-discard'

export const gitDiscardBridge: GitDiscardApi = {
  discardMany: (projectId, paths) =>
    ipcRenderer.invoke(gitDiscardChannels.discardMany, projectId, paths),
}
