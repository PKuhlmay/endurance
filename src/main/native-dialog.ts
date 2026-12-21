import {
  dialog,
  type BrowserWindow,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
} from 'electron'

/** The name of the app as it is shown to people: the menu and the title of every native question. */
export const appName = 'Endurance'

/**
 * The native questions of the app (IDE-176). Every one has a title: Windows and Linux show it in
 * the title bar of the dialog, and a screen reader reads it before the message. A macOS sheet
 * has none to show, so the title costs nothing there. Nothing else in the main process calls
 * `dialog.showMessageBox` (a unit test checks).
 */
export function showQuestion(
  window: BrowserWindow,
  options: MessageBoxOptions,
): Promise<MessageBoxReturnValue> {
  return dialog.showMessageBox(window, { title: appName, ...options })
}

/** The same, blocking: for the one answer that the page needs before it unloads. */
export function showQuestionSync(window: BrowserWindow, options: MessageBoxOptions): number {
  return dialog.showMessageBoxSync(window, { title: appName, ...options })
}
