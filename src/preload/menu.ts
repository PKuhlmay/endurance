import { menuChannels, type MenuApi, type MenuCommand } from '../shared/menu'
import { subscribe } from './subscribe'

export const menuBridge: MenuApi = {
  onCommand: (listener) => subscribe<MenuCommand>(menuChannels.command, listener),
}
