import { ipcRenderer } from 'electron'
import { gitBranchesChannels, type GitBranchesApi } from '../shared/git-branches'

export const gitBranchesBridge: GitBranchesApi = {
  listBranches: (projectId) => ipcRenderer.invoke(gitBranchesChannels.list, projectId),
  uncommittedCount: (projectId) => ipcRenderer.invoke(gitBranchesChannels.uncommitted, projectId),
  switchBranch: (projectId, name) =>
    ipcRenderer.invoke(gitBranchesChannels.switch, projectId, name),
  switchToRemote: (projectId, remote, name) =>
    ipcRenderer.invoke(gitBranchesChannels.switchRemote, projectId, remote, name),
  createBranch: (projectId, name) =>
    ipcRenderer.invoke(gitBranchesChannels.create, projectId, name),
}
