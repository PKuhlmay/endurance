import { ipcRenderer } from 'electron'
import { gitWorktreesChannels, type GitWorktreesApi } from '../shared/git-worktrees'

export const gitWorktreesBridge: GitWorktreesApi = {
  listWorktrees: (projectId) => ipcRenderer.invoke(gitWorktreesChannels.list, projectId),
  worktreeChanges: (projectId, folder) =>
    ipcRenderer.invoke(gitWorktreesChannels.changes, projectId, folder),
  openWorktree: (projectId, folder) =>
    ipcRenderer.invoke(gitWorktreesChannels.open, projectId, folder),
  revealWorktree: (projectId, folder) =>
    ipcRenderer.invoke(gitWorktreesChannels.reveal, projectId, folder),
}
