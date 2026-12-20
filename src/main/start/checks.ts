/** Checks of what the UI sends for a clone or a new project. The messages are for the UI. */
import { message, type LocalizedText } from '../../shared/i18n'
import { isWindowsName } from '../../shared/paths'
import { currentPlatform, type Platform } from '../platform'

const allowedProtocols = ['file', 'git', 'http', 'https', 'ssh']

/** The same protocols, the way `GIT_ALLOW_PROTOCOL` takes them. */
export const gitProtocols = allowedProtocols.join(':')

const hasControlCharacter = (text: string): boolean =>
  [...text].some((char) => char < ' ' || char === '\x7f')

/** ssh would read a user or host that starts with "-" as an option. */
function serverProblem(authority: string): LocalizedText | null {
  const host = authority.slice(authority.lastIndexOf('@') + 1)
  return authority.startsWith('-') || host.startsWith('-')
    ? message('start.main.address.serverDash')
    : null
}

/**
 * Why git must not get this address, or null. Only three forms are let through: a URL with a
 * known protocol, the short SSH form `[user@]host:path`, and an absolute folder path.
 */
export function cloneAddressProblem(
  address: string,
  platform: Platform = currentPlatform(),
): LocalizedText | null {
  if (address === '') return message('start.main.address.empty')
  if (hasControlCharacter(address)) return message('start.main.address.control')
  if (address.startsWith('-')) return message('start.main.address.dash')
  // `<helper>::<address>` makes git start another program, with `ext::` any command at all.
  if (/^[a-z0-9][a-z0-9+.-]*::/i.test(address)) return message('start.main.address.helper')
  if (address.startsWith('/')) return null
  // A folder with a drive or on a share. Without this, "C:" would read as an SSH host (IDE-117).
  const windows = platform === 'win32'
  if (windows && /^(?:[A-Za-z]:[\\/]|\\\\)/.test(address)) return null

  const url = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)/i.exec(address)
  if (url) {
    const [, protocol = '', authority = ''] = url
    if (allowedProtocols.includes(protocol.toLowerCase())) return serverProblem(authority)
    return message('start.main.address.protocol', { protocol })
  }
  // A slash in front of the colon would make it a relative path.
  const short = /^((?:[^/:@\s]+@)?[^/:\s]+):(?!:)/.exec(address)
  if (short) return serverProblem(short[1] ?? '')
  return message(windows ? 'start.main.address.incompleteWindows' : 'start.main.address.incomplete')
}

/** Why `name` cannot be the folder of a new project, or null. */
export function folderNameProblem(
  name: string,
  platform: Platform = currentPlatform(),
): LocalizedText | null {
  if (name === '') return message('start.main.folder.empty')
  if (name === '.' || name === '..' || name.includes('/') || hasControlCharacter(name)) {
    return message('start.main.folder.invalid')
  }
  if (platform === 'win32' && !isWindowsName(name)) return message('start.main.folder.windows')
  // A repository cloned into ".git" would turn the folder around it into a repository whose
  // configuration, and so the programs git runs, comes from the cloned files.
  // Windows also knows ".git" as the short name "GIT~1" (and "GIT~2", …).
  if (name.toLowerCase() === '.git' || (platform === 'win32' && /^git~\d+$/i.test(name))) {
    return message('start.main.folder.git')
  }
  if (Buffer.byteLength(name) > 255) return message('start.main.folder.long')
  return null
}
