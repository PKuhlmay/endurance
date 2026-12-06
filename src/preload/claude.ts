import { ipcRenderer } from 'electron'
import { claudeChannels, type ClaudeApi } from '../shared/claude'
import { subscribe } from './subscribe'

export const claudeBridge: ClaudeApi = {
  create: (projectId) => ipcRenderer.invoke(claudeChannels.create, projectId),
  start: (sessionId, terminalId, { cols, rows }) =>
    ipcRenderer.invoke(claudeChannels.start, sessionId, terminalId, { cols, rows }),
  rename: (sessionId, title) => ipcRenderer.invoke(claudeChannels.rename, sessionId, title),
  close: (sessionId) => ipcRenderer.invoke(claudeChannels.close, sessionId),
  reportProgramStatus: (sessionId, data) =>
    ipcRenderer.send(claudeChannels.reportProgramStatus, sessionId, data),
  onStatusChanged: (listener) => subscribe(claudeChannels.statusChanged, listener),
  reportFrontProject: (projectId) =>
    ipcRenderer.send(claudeChannels.reportFrontProject, projectId),
  onRevealRequested: (listener) => subscribe(claudeChannels.revealRequested, listener),
  list: (projectId) => ipcRenderer.invoke(claudeChannels.list, projectId),
  activate: (sessionId) => ipcRenderer.send(claudeChannels.activate, sessionId),
  problem: (sessionId) => ipcRenderer.invoke(claudeChannels.problem, sessionId),
  restart: (sessionId, mode) => ipcRenderer.invoke(claudeChannels.restart, sessionId, mode),
  createInCopy: (projectId, name) =>
    ipcRenderer.invoke(claudeChannels.createInCopy, projectId, name),
  copies: (projectId) => ipcRenderer.invoke(claudeChannels.copies, projectId),
  openCopy: (sessionId) => ipcRenderer.invoke(claudeChannels.openCopy, sessionId),
  removeCopy: (projectId, name) => ipcRenderer.invoke(claudeChannels.removeCopy, projectId, name),
  onCopyNotice: (listener) => subscribe(claudeChannels.copyNotice, listener),
}
