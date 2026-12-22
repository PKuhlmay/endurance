import { ipcRenderer } from 'electron'
import { gitCopyMergeChannels, type GitCopyMergeApi } from '../shared/git-copy-merge'

export const gitCopyMergeBridge: GitCopyMergeApi = {
  mergeCopy: (projectId, name) => ipcRenderer.invoke(gitCopyMergeChannels.merge, projectId, name),
}
