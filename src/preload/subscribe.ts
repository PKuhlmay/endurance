import { ipcRenderer, type IpcRendererEvent } from 'electron'

/**
 * For the bridge functions that report events of the main process. The UI only gets the
 * payload, never the Electron event or `ipcRenderer`. Returns the way to unsubscribe.
 */
export function subscribe<Payload>(
  channel: string,
  listener: (payload: Payload) => void,
): () => void {
  const forward = (_event: IpcRendererEvent, payload: Payload): void => listener(payload)
  ipcRenderer.on(channel, forward)
  return () => {
    ipcRenderer.removeListener(channel, forward)
  }
}
