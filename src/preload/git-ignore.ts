import { ipcRenderer } from 'electron'
import { gitIgnoreChannels } from '../shared/git-ignore'
import type { GitIgnoreApi } from '../shared/git-ignore'

export const gitIgnoreBridge: GitIgnoreApi = {
  addToGitignore: (projectId, path) =>
    ipcRenderer.invoke(gitIgnoreChannels.add, projectId, path),
}
