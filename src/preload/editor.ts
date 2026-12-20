import { ipcRenderer } from 'electron'
import { editorChannels, type EditorApi, type WatchedFile } from '../shared/editor'
import { subscribe } from './subscribe'

export const editorBridge: EditorApi = {
  read: (projectId, path) => ipcRenderer.invoke(editorChannels.read, projectId, path),
  write: (projectId, path, content, expected) =>
    ipcRenderer.invoke(editorChannels.write, projectId, path, content, expected),
  readImage: (projectId, path) => ipcRenderer.invoke(editorChannels.readImage, projectId, path),
  openExternal: (url) => ipcRenderer.invoke(editorChannels.openExternal, url),
  watch: (files) => ipcRenderer.invoke(editorChannels.watch, files),
  focus: (projectId) => ipcRenderer.send(editorChannels.focus, projectId),
  onChanged: (listener) => subscribe<WatchedFile>(editorChannels.changed, listener),
  onCloseTab: (listener) => subscribe<null>(editorChannels.closeTab, () => listener()),
  reportUnsaved: (list) => ipcRenderer.send(editorChannels.reportUnsaved, list),
  onSaveAll: (listener) => subscribe<number>(editorChannels.saveAll, listener),
  answerSaveAll: (id, saved) => ipcRenderer.send(editorChannels.savedAll, id, saved),
}
