import { ipcRenderer } from 'electron'
import { menuChannels, type MenuApi, type MenuCommand } from '../shared/menu'
import { subscribe } from './subscribe'

export const menuBridge: MenuApi = {
  onCommand: (listener) => subscribe<MenuCommand>(menuChannels.command, listener),
  showTextMenu: (request) => ipcRenderer.send(menuChannels.textMenu, request),
}
