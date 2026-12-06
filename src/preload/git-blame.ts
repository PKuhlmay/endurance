import { ipcRenderer } from 'electron'
import { gitBlameChannels } from '../shared/git-blame'
import type { GitBlameApi } from '../shared/git-blame'
import { subscribe } from './subscribe'

export const gitBlameBridge: GitBlameApi = {
  readBlame: (projectId, path, content) =>
    ipcRenderer.invoke(gitBlameChannels.read, projectId, path, content),
  setBlameMenu: (state) => ipcRenderer.invoke(gitBlameChannels.menu, state),
  onToggleBlame: (listener) => subscribe<null>(gitBlameChannels.toggle, () => listener()),
}
