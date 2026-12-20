import { ipcRenderer } from 'electron'
import { usageChannels, type UsageApi } from '../shared/usage'
import { subscribe } from './subscribe'

export const usageBridge: UsageApi = {
  watch: (active) => ipcRenderer.send(usageChannels.watch, active),
  detail: (open) => ipcRenderer.send(usageChannels.detail, open),
  onChanged: (listener) => subscribe(usageChannels.changed, listener),
}
