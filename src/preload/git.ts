import { ipcRenderer } from 'electron'
import { gitChannels, type GitApi, type GitStatusApi } from '../shared/git'
import { gitBlameBridge } from './git-blame'
import { gitBranchesBridge } from './git-branches'
import { gitCommitBridge } from './git-commit'
import { gitConflictsBridge } from './git-conflicts'
import { gitCopyBridge } from './git-copy'
import { gitCopyMergeBridge } from './git-copy-merge'
import { gitDiscardBridge } from './git-discard'
import { gitDiffBridge } from './git-diff'
import { gitIgnoreBridge } from './git-ignore'
import { gitLogBridge } from './git-log'
import { gitMarkersBridge } from './git-markers'
import { gitSyncBridge } from './git-sync'
import { gitWorktreeSizesBridge } from './git-worktree-sizes'
import { gitWorktreesBridge } from './git-worktrees'
import { subscribe } from './subscribe'

const gitStatusBridge: GitStatusApi = {
  status: (projectId, known) => ipcRenderer.invoke(gitChannels.status, projectId, known),
  discard: (projectId, path) => ipcRenderer.invoke(gitChannels.discard, projectId, path),
  onChanged: (listener) => subscribe(gitChannels.changed, listener),
}

export const gitBridge: GitApi = {
  ...gitStatusBridge,
  ...gitMarkersBridge,
  ...gitDiffBridge,
  ...gitCommitBridge,
  ...gitConflictsBridge,
  ...gitCopyBridge,
  ...gitCopyMergeBridge,
  ...gitDiscardBridge,
  ...gitIgnoreBridge,
  ...gitSyncBridge,
  ...gitBranchesBridge,
  ...gitLogBridge,
  ...gitBlameBridge,
  ...gitWorktreesBridge,
  ...gitWorktreeSizesBridge,
}
