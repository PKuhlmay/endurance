import { ipcRenderer } from 'electron'
import { processesChannels, type ProcessesApi } from '../shared/processes'
import { subscribe } from './subscribe'

export const processesBridge: ProcessesApi = {
  watch: (active) => ipcRenderer.send(processesChannels.watch, active),
  detail: (open) => ipcRenderer.send(processesChannels.detail, open),
  stop: (id, force) => ipcRenderer.invoke(processesChannels.stop, id, force),
  stopAll: () => ipcRenderer.invoke(processesChannels.stopAll),
  openPort: (id, port) => ipcRenderer.send(processesChannels.openPort, id, port),
  onChanged: (listener) => subscribe(processesChannels.changed, listener),
}
