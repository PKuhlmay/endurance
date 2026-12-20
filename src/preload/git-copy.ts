import { ipcRenderer } from 'electron'
import { gitCopyChannels, type GitCopyApi } from '../shared/git-copy'

export const gitCopyBridge: GitCopyApi = {
  copyCommitId: (projectId, commit) =>
    ipcRenderer.invoke(gitCopyChannels.copyCommitId, projectId, commit),
}
