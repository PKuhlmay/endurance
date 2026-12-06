import { ipcRenderer } from 'electron'
import { gitLogChannels, type GitLogApi } from '../shared/git-log'

export const gitLogBridge: GitLogApi = {
  readLog: (request) => ipcRenderer.invoke(gitLogChannels.read, request),
  readCommit: (request) => ipcRenderer.invoke(gitLogChannels.commit, request),
}
