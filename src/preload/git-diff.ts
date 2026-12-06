import { ipcRenderer } from 'electron'
import { gitDiffChannels, type GitDiffApi } from '../shared/git-diff'

export const gitDiffBridge: GitDiffApi = {
  readDiff: (request) => ipcRenderer.invoke(gitDiffChannels.read, request),
}
