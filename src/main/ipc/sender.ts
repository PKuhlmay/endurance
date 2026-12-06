import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { isSamePage } from '../window/page-url'

/** True only for the main frame of our own window while it shows our own page. */
export function isTrustedSender(
  event: IpcMainInvokeEvent | IpcMainEvent,
  contents: WebContents | null,
  pageUrl: string,
): boolean {
  const frame = event.senderFrame
  return (
    contents !== null &&
    event.sender === contents &&
    frame !== null &&
    frame.parent === null &&
    isSamePage(frame.url, pageUrl)
  )
}
