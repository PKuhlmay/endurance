import type { BrowserWindow } from 'electron'
import type { IpcRegistrar } from './ipc/handle'
import type { EventSender } from './ipc/send'
import type { ProjectRegistry } from './projects/registry'

/** What a domain of the main process gets. It takes what it needs. */
export interface MainContext {
  ipc: IpcRegistrar
  /** Sends an event to the UI. */
  send: EventSender
  projects: ProjectRegistry
  /** The app window, for native dialogs. Null before the app is ready. */
  window: () => BrowserWindow | null
}

export type RegisterDomain = (context: MainContext) => void
