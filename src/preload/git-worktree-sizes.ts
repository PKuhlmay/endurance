import { ipcRenderer } from 'electron'
import {
  gitWorktreeSizesChannels,
  type GitWorktreeSizesApi,
} from '../shared/git-worktree-sizes'
import { subscribe } from './subscribe'

export const gitWorktreeSizesBridge: GitWorktreeSizesApi = {
  readWorktreeSizes: (projectId) =>
    ipcRenderer.invoke(gitWorktreeSizesChannels.read, projectId),
  measureWorktreeSizes: (projectId) =>
    ipcRenderer.invoke(gitWorktreeSizesChannels.measure, projectId),
  onWorktreeSizesChanged: (listener) => subscribe(gitWorktreeSizesChannels.changed, listener),
}
