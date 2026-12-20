/*
 * The terminals of the app: programs in pseudo-terminals of the main process, shown by xterm.js
 * in the UI. The UI names a program kind (here: the user's shell) and a project, never a command
 * or a folder. Writing, resizing, acknowledging and closing work for a terminal of any kind,
 * also for those of the Claude sessions (`claude.ts`).
 */

import type { FileResult } from './files'

/** The answer to a click on a path in the output: `cancelled` is the user's "no", not a failure. */
export type OpenHtmlResult = FileResult | { ok: false; reason: 'cancelled' }

export const terminalChannels = {
  openShell: 'terminal:open-shell',
  runScript: 'terminal:run-script',
  write: 'terminal:write',
  resize: 'terminal:resize',
  acknowledge: 'terminal:acknowledge',
  close: 'terminal:close',
  confirmCloseProject: 'terminal:confirm-close-project',
  openHtml: 'terminal:open-html',
  data: 'terminal:data',
  exit: 'terminal:exit',
} as const

/** What the user chose in the question before a project closes. */
export type CloseAnswer = 'cancel' | 'close' | 'save'

export interface TerminalSize {
  cols: number
  rows: number
}

/** The largest number of columns or rows the main process takes. */
export const terminalSizeLimit = 2000

/** The longest name the user can give a terminal tab, in UTF-16 units. */
export const terminalTitleLimit = 60

/** A name as it is kept: one line, trimmed and not too long. Empty if nothing is left. */
export function cleanTerminalTitle(title: string): string {
  return title
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, terminalTitleLimit)
    .trim()
}

/** What a started terminal runs. */
export interface StartedTerminal {
  /** Short name of the program, for the tab. */
  title: string
}

export interface TerminalData {
  id: string
  data: string
}

export interface TerminalExit {
  id: string
  exitCode: number
  /** The signal that ended the program, otherwise null. */
  signal: number | null
}

export interface TerminalApi {
  /**
   * Starts the user's shell in the folder of the project. `id` is a new UUID that the UI makes:
   * output can arrive before this resolves.
   */
  openShell(projectId: string, id: string, size: TerminalSize): Promise<StartedTerminal>
  /**
   * Runs a script of a package.json of the project with the project's package manager, in the
   * folder of that file. The UI only names the file and the script; the main process reads the
   * file, checks the path, and decides what runs. `id` is a new UUID, as for `openShell`.
   */
  runScript(
    projectId: string,
    id: string,
    size: TerminalSize,
    packageJson: string,
    script: string,
  ): Promise<StartedTerminal>
  write(id: string, data: string): void
  resize(id: string, size: TerminalSize): void
  /** Tells that `length` characters of output have been processed. Without it, output stops. */
  acknowledge(id: string, length: number): void
  /**
   * Ends the program and its processes, after asking the user if a foreground job or a Claude
   * session is running in it. Resolves to false if the user keeps the terminal.
   */
  close(id: string): Promise<boolean>
  /**
   * Asks the user one question before the project closes (IDE-192): the unsaved files that the
   * UI names, foreground jobs and Claude sessions in its terminals, and a git operation under
   * way. Ends nothing. `save` is "Alle speichern und schließen": the UI saves, then closes.
   */
  confirmCloseProject(projectId: string, unsaved: readonly string[]): Promise<CloseAnswer>
  /**
   * Opens the HTML file at an absolute path from the output of a terminal in the default browser
   * (IDE-95). The main process opens only a file that ends in .html or .htm, as given and with
   * links resolved; a file that is gone is "missing". Outside of the open projects and the
   * folders of the terminals it asks the user first ("cancelled" if they say no), and a path over
   * the network or to a device rejects (IDE-139).
   */
  openHtml(path: string): Promise<OpenHtmlResult>
  onData(listener: (event: TerminalData) => void): () => void
  onExit(listener: (event: TerminalExit) => void): () => void
}
