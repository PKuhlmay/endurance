import { ipcRenderer } from 'electron'
import {
  languageChannels,
  type LanguageApi,
  type LanguageMessage,
  type LanguageServerStatus,
} from '../shared/language'
import { subscribe } from './subscribe'

export const languageBridge: LanguageApi = {
  start: (projectId, server) => ipcRenderer.invoke(languageChannels.start, projectId, server),
  stop: (projectId) => ipcRenderer.invoke(languageChannels.stop, projectId),
  send: (projectId, server, message) =>
    ipcRenderer.send(languageChannels.send, projectId, server, message),
  onMessage: (listener) => subscribe<LanguageMessage>(languageChannels.message, listener),
  onStatus: (listener) => subscribe<LanguageServerStatus>(languageChannels.status, listener),
}
