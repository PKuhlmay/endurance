import { toSlashes } from '../../../../shared/paths'

/**
 * The folder name that `git clone` would pick for an address: its last part without ".git".
 * Only a suggestion; the main process checks whatever name it gets. Empty if there is none.
 */
export function folderNameFor(address: string): string {
  // A local folder of Windows has "\" between its parts.
  const trimmed = toSlashes(address.trim())
    .replace(/\/+$/, '')
    .replace(/\/\.git$/, '')
    .replace(/\/+$/, '')
  // A URL without a path: the server's name, without user and port.
  const server = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?$/i.exec(trimmed)
  const last = server?.[1] ?? trimmed.split(/[/:]/).at(-1) ?? ''
  const name = last.replace(/\.git$/, '')
  return name === '.' || name === '..' ? '' : name
}
