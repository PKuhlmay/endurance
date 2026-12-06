import { realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isHtmlPath, type FileResult } from '../../shared/files'
import { terminalChannels } from '../../shared/terminal'
import { failureOf } from '../files/operations'
import type { IpcRegistrar } from '../ipc/handle'

const isString = (value: unknown): value is string => typeof value === 'string'

/**
 * Opens an HTML file in the default browser, as a file:// address: for a path that the user
 * clicked in the output of a terminal or a Claude session. The path may lie anywhere (the page
 * of another repository), so there is no project to check it against; what keeps this from being
 * a way to start programs is that only a page opens, judged on the given path and on the real
 * one, after all links are resolved. Anything else rejects; a file that is gone is `missing`.
 */
export async function openHtmlFile(
  path: string,
  open: (url: string) => Promise<void>,
): Promise<FileResult> {
  // Not for the page to decide: whatever the system opens for a file address may start a program.
  if (!isHtmlPath(path)) throw new Error(`Not an HTML file: ${path}`)
  if (path.includes('\0')) throw new Error('Path contains a NUL character')
  if (!isAbsolute(path)) throw new Error(`Not an absolute path: ${path}`)
  let file: string
  try {
    file = await realpath(path)
  } catch (error) {
    return failureOf(error)
  }
  if (!isHtmlPath(file)) throw new Error(`Not an HTML file: ${file}`)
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
): void {
  ipc.handle(terminalChannels.openHtml, [isString], (path) => openHtmlFile(path, open))
}
