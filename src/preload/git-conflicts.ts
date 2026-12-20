import { ipcRenderer } from 'electron'
import { gitConflictChannels, type GitConflictsApi } from '../shared/git-conflicts'

export const gitConflictsBridge: GitConflictsApi = {
  conflictActivity: (projectId) => ipcRenderer.invoke(gitConflictChannels.activity, projectId),
  markResolved: (projectId, path) =>
    ipcRenderer.invoke(gitConflictChannels.resolve, projectId, path),
  abortActivity: (projectId, activity) =>
    ipcRenderer.invoke(gitConflictChannels.abort, projectId, activity),
}
