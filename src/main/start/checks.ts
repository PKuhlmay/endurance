/** Checks of what the UI sends for a clone or a new project. The messages are for the UI. */
import { isWindowsName } from '../../shared/paths'
import { currentPlatform, type Platform } from '../platform'

const allowedProtocols = ['file', 'git', 'http', 'https', 'ssh']

/** The same protocols, the way `GIT_ALLOW_PROTOCOL` takes them. */
export const gitProtocols = allowedProtocols.join(':')

const hasControlCharacter = (text: string): boolean =>
  [...text].some((char) => char < ' ' || char === '\x7f')

/** ssh would read a user or host that starts with "-" as an option. */
function serverProblem(authority: string): string | null {
  const host = authority.slice(authority.lastIndexOf('@') + 1)
  return authority.startsWith('-') || host.startsWith('-')
    ? 'Server und Benutzername in der Adresse dürfen nicht mit „-“ beginnen.'
    : null
}

/**
 * Why git must not get this address, or null. Only three forms are let through: a URL with a
 * known protocol, the short SSH form `[user@]host:path`, and an absolute folder path.
 */
export function cloneAddressProblem(
  address: string,
  platform: Platform = currentPlatform(),
): string | null {
  if (address === '') return 'Bitte gib eine Adresse ein.'
  if (hasControlCharacter(address)) return 'Die Adresse enthält Zeichen, die nicht erlaubt sind.'
  if (address.startsWith('-')) return 'Die Adresse darf nicht mit „-“ beginnen.'
  // `<helper>::<address>` makes git start another program, with `ext::` any command at all.
  if (/^[a-z0-9][a-z0-9+.-]*::/i.test(address)) {
    return 'Adressen mit „::“ starten andere Programme und werden nicht unterstützt.'
  }
  if (address.startsWith('/')) return null
  // A folder with a drive or on a share. Without this, "C:" would read as an SSH host (IDE-117).
  const windows = platform === 'win32'
  if (windows && /^(?:[A-Za-z]:[\\/]|\\\\)/.test(address)) return null

  const url = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)/i.exec(address)
  if (url) {
    const [, protocol = '', authority = ''] = url
    if (allowedProtocols.includes(protocol.toLowerCase())) return serverProblem(authority)
    return `Das Protokoll „${protocol}“ wird nicht unterstützt. Möglich sind https, http, ssh, git und file.`
  }
  // A slash in front of the colon would make it a relative path.
  const short = /^((?:[^/:@\s]+@)?[^/:\s]+):(?!:)/.exec(address)
  if (short) return serverProblem(short[1] ?? '')
  const folder = windows ? 'wie „C:\\Projekte\\name“' : 'ab „/“'
  return `Bitte gib eine vollständige Adresse an: https://…, git@server:projekt.git oder einen Ordnerpfad ${folder}.`
}

/** Why `name` cannot be the folder of a new project, or null. */
export function folderNameProblem(
  name: string,
  platform: Platform = currentPlatform(),
): string | null {
  if (name === '') return 'Bitte gib einen Ordnernamen ein.'
  if (name === '.' || name === '..' || name.includes('/') || hasControlCharacter(name)) {
    return 'Dieser Ordnername ist nicht möglich: ohne Schrägstrich, und nicht „.“ oder „..“.'
  }
  if (platform === 'win32' && !isWindowsName(name)) {
    return 'Dieser Ordnername ist unter Windows nicht möglich: ohne \\ : * ? " < > |, und ohne Punkt oder Leerzeichen am Ende.'
  }
  // A repository cloned into ".git" would turn the folder around it into a repository whose
  // configuration, and so the programs git runs, comes from the cloned files.
  if (name.toLowerCase() === '.git') return 'Der Ordnername „.git“ ist Git vorbehalten.'
  if (Buffer.byteLength(name) > 255) return 'Der Ordnername ist zu lang.'
  return null
}
