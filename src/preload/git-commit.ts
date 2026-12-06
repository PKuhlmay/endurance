import { ipcRenderer } from 'electron'
import { gitCommitChannels, type GitCommitApi } from '../shared/git-commit'

export const gitCommitBridge: GitCommitApi = {
  commit: (request) => ipcRenderer.invoke(gitCommitChannels.commit, request),
}
