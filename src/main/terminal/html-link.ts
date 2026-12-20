import { realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isHtmlPath } from '../../shared/files'
import { isAtOrBelowPath, isNetworkPath } from '../../shared/paths'
import { terminalChannels, type OpenHtmlResult } from '../../shared/terminal'
import { failureOf } from '../files/operations'
import type { IpcRegistrar } from '../ipc/handle'

const isString = (value: unknown): value is string => typeof value === 'string'

/** What judges a path from the output of a terminal. */
export interface HtmlLinkContext {
  /** The folders whose pages open without a question: the open projects and what runs in. */
  folders(): readonly string[]
  /** The native question before a page outside of them opens. True means: open it. */
  ask(path: string): Promise<boolean>
}

/**
 * Opens an HTML file in the default browser, as a file:// address: for a path that the user
 * clicked in the output of a terminal or a Claude session. What keeps this from being a way to
 * start programs is that only a page opens, judged on the given path and on the real one, after
 * all links are resolved. What keeps it from being a way to probe the machine, or a network, is
 * that a page opens unasked only inside an open project or the folder of a session (the page of
 * another repository is one the user confirms), and that a path over the network or to a device
 * is never looked at unless it lies in one of those folders: Windows opens an SMB connection
 * for it (IDE-139). Anything else rejects; a file that is gone is `missing`.
 */
export async function openHtmlFile(
  path: string,
  open: (url: string) => Promise<void>,
  { folders, ask }: HtmlLinkContext,
): Promise<OpenHtmlResult> {
  // Not for the page to decide: whatever the system opens for a file address may start a program.
  if (!isHtmlPath(path)) throw new Error(`Not an HTML file: ${path}`)
  if (path.includes('\0')) throw new Error('Path contains a NUL character')
  if (!isAbsolute(path) && !isNetworkPath(path)) throw new Error(`Not an absolute path: ${path}`)
  const inside = (place: string): boolean => folders().some((folder) => isAtOrBelowPath(place, folder))
  // Judged on the spelling, before the file system hears of it.
  if (isNetworkPath(path) && !inside(path)) throw new Error(`Not a local path: ${path}`)
  let asked = false
  const mayOpen = async (place: string): Promise<boolean> => {
    if (inside(place) || asked) return true
    asked = true
    return ask(place)
  }
  if (!(await mayOpen(path))) return { ok: false, reason: 'cancelled' }
  let file: string
  try {
    file = await realpath(path)
  } catch (error) {
    return failureOf(error)
  }
  if (!isHtmlPath(file)) throw new Error(`Not an HTML file: ${file}`)
  // A link inside a project can lead anywhere.
  if (isNetworkPath(file) && !inside(file)) throw new Error(`Not a local path: ${file}`)
  if (!(await mayOpen(file))) return { ok: false, reason: 'cancelled' }
  try {
    if (!(await stat(file)).isFile()) return { ok: false, reason: 'missing' }
    await open(pathToFileURL(file).href)
    return { ok: true }
  } catch (error) {
    return failureOf(error)
  }
}

/** The channel behind the clickable paths in terminals (IDE-95). */
export function registerHtmlLinkIpc(
  ipc: IpcRegistrar,
  open: (url: string) => Promise<void>,
  context: HtmlLinkContext,
): void {
  ipc.handle(terminalChannels.openHtml, [isString], (path) => openHtmlFile(path, open, context))
}
