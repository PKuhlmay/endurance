import { ipcRenderer } from 'electron'
import { terminalChannels, type TerminalApi } from '../shared/terminal'
import { subscribe } from './subscribe'

export const terminalBridge: TerminalApi = {
  openShell: (projectId, id, { cols, rows }) =>
    ipcRenderer.invoke(terminalChannels.openShell, projectId, id, { cols, rows }),
  runScript: (projectId, id, { cols, rows }, packageJson, script) =>
    ipcRenderer.invoke(
      terminalChannels.runScript,
      projectId,
      id,
      { cols, rows },
      packageJson,
      script,
    ),
  write: (id, data) => ipcRenderer.send(terminalChannels.write, id, data),
  resize: (id, { cols, rows }) => ipcRenderer.send(terminalChannels.resize, id, { cols, rows }),
  acknowledge: (id, length) => ipcRenderer.send(terminalChannels.acknowledge, id, length),
  close: (id) => ipcRenderer.invoke(terminalChannels.close, id),
  confirmCloseProject: (projectId, unsaved) =>
    ipcRenderer.invoke(terminalChannels.confirmCloseProject, projectId, unsaved),
  openHtml: (path) => ipcRenderer.invoke(terminalChannels.openHtml, path),
  onData: (listener) => subscribe(terminalChannels.data, listener),
  onExit: (listener) => subscribe(terminalChannels.exit, listener),
}
