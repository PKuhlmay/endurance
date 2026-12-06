import type { WebContents } from 'electron'
import { isSamePage } from '../window/page-url'

/** Sends an event to the UI. Channel names are `<domain>:<event>`. */
export type EventSender = (channel: string, payload: unknown) => void

/**
 * Events can carry file names and contents, so they only go to the app window while it shows
 * the app page. Without such a window, the event is dropped.
 */
export function createEventSender(
  getContents: () => WebContents | null,
  pageUrl: string,
): EventSender {
  return (channel, payload) => {
    const contents = getContents()
    if (contents === null || contents.isDestroyed()) return
    if (isSamePage(contents.mainFrame.url, pageUrl)) contents.send(channel, payload)
  }
}
