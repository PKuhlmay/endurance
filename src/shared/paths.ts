/*
 * The one place that takes file system paths apart and puts them together (IDE-117), for the UI
 * and the main process alike. A path is spelled the way its system spells it and goes over the
 * bridge unchanged, and its form says which system that is, so nothing here asks for the
 * platform: a drive (C:\), a network share (\\server\share) or "~\" is Windows, where both
 * separators count and case does not. In every other path only "/" separates, and a backslash
 * is a character of a name. See "Paths" in docs/architecture.md.
 */

export const isWindowsPath = (path: string): boolean =>
  /^(?:[A-Za-z]:(?:[\\/]|$)|\\\\|\/\/|~\\)/.test(path)

export const separatorOf = (path: string): '/' | '\\' => (isWindowsPath(path) ? '\\' : '/')

/** A Windows path with "/" only; any other path as it is. */
export const toSlashes = (path: string): string =>
  isWindowsPath(path) ? path.replaceAll('\\', '/') : path

/** A path that git prints with "/" on Windows, in the spelling of the system. */
export const nativePath = (path: string): string =>
  isWindowsPath(path)
    ? path.replaceAll('/', '\\').replace(/^[a-z](?=:)/, (drive) => drive.toUpperCase())
    : path

/** Where the last separator at or before `from` is; -1 if there is none. */
function lastSeparator(path: string, from = path.length): number {
  const slash = path.lastIndexOf('/', from)
  return isWindowsPath(path) ? Math.max(slash, path.lastIndexOf('\\', from)) : slash
}

/**
 * A name that Windows takes for a device, whatever comes after a dot: CON, PRN, AUX, NUL,
 * COM0-9, LPT0-9 (also with the superscript digits) and the console handles. Trailing spaces
 * before the dot do not help either.
 */
const windowsDeviceName = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:[. ].*)?$/i

/**
 * Whether Windows takes this as one name as it stands: no separator, no control character, no
 * ":" (which would write a hidden stream into another file), no wildcard, no device name (`CON`,
 * `nul.txt`), and no dot or space at the end, which Windows drops.
 */
export const isWindowsName = (name: string): boolean =>
  // eslint-disable-next-line no-control-regex -- control characters are what is refused
  !/[\\/:*?"<>|\u0000-\u001f]|[. ]$/.test(name) && !windowsDeviceName.test(name)

/**
 * Whether a path leads over a network or to a device without a disk behind it, which the main
 * process must not hand to the file system unasked: Windows opens an SMB connection for it, and
 * so sends the user's NetNTLM hash to the host (`\\host\share`, `//host/share`, and the device
 * forms `\\?\` and `\\.\`); the Mac mounts `/net/<host>` on access (autofs). A project whose own
 * root is such a path is the exception, and judged by the caller.
 */
export const isNetworkPath = (path: string): boolean =>
  /^[\\/]{2}/.test(path) || /^\/net(?:\/|$)/.test(path)

/** The drive or share that a Windows path starts with, the separator behind it included. */
const windowsRoot = /^(?:[A-Za-z]:[\\/]?|[\\/]{2}[^\\/]+[\\/]+[^\\/]+[\\/]?|~[\\/]?)/

/**
 * Whether every name below the drive or share of a Windows path is one that Windows keeps as it
 * stands (no stream, no device name). A path of any other form passes: its names are not
 * Windows names.
 */
export const hasWindowsNames = (path: string): boolean =>
  !isWindowsPath(path) ||
  path
    .replace(windowsRoot, '')
    .split(/[\\/]/)
    .every((name) => name === '' || isWindowsName(name))

/** The name after the last separator: of a file or a folder. */
export const baseName = (path: string): string => path.slice(lastSeparator(path) + 1)

/** The folder that holds the entry at `path`; a root holds itself. */
export function parentPath(path: string): string {
  if (!isWindowsPath(path)) return path.slice(0, Math.max(path.lastIndexOf('/'), 1))
  const root = windowsRoot.exec(path)?.[0] ?? ''
  const at = lastSeparator(path)
  return at < root.length ? root : path.slice(0, at)
}

/** What is before the name; empty for a name alone. For relative paths in lists. */
export const folderPart = (path: string): string =>
  path.slice(0, Math.max(lastSeparator(path), 0))

export const pathParts = (path: string): string[] =>
  path.split(isWindowsPath(path) ? /[\\/]/ : '/')

const asFolder = (folder: string): string => {
  const ended = folder.endsWith('/') || (isWindowsPath(folder) && folder.endsWith('\\'))
  return ended ? folder : folder + separatorOf(folder)
}

/** `name` below `folder`. It may be several names joined with "/", as git spells them. */
export const childPath = (folder: string, name: string): string =>
  asFolder(folder) + (isWindowsPath(folder) ? name.replaceAll('/', '\\') : name)

/**
 * What two spellings of one path share: on Windows neither the case nor the kind of separator
 * counts. One character stays one, so that a place in the key is the same place in the path.
 */
export function pathKey(path: string): string {
  if (!isWindowsPath(path)) return path
  return path.replaceAll('\\', '/').replace(/./gsu, (char) => {
    const lower = char.toLowerCase()
    return lower.length === char.length ? lower : char
  })
}

/** Whether both are spellings of one path. A comparison of spellings only. */
export const isSamePath = (a: string, b: string): boolean => pathKey(a) === pathKey(b)

const folderKey = (folder: string): string => {
  const key = pathKey(folder)
  return key.endsWith('/') ? key : `${key}/`
}

/** Whether `path` names `folder` or something below it. A comparison of spellings only. */
export const isAtOrBelowPath = (path: string, folder: string): boolean =>
  isSamePath(path, folder) || pathKey(path).startsWith(folderKey(folder))

/**
 * The way from the folder `root` to `path`, with slashes and without a leading "./". Null for
 * the folder itself and for what is not below it.
 */
export function relativePath(root: string, path: string): string | null {
  const prefix = folderKey(root)
  const key = pathKey(path)
  if (key.length <= prefix.length || !key.startsWith(prefix)) return null
  const rest = path.slice(prefix.length)
  return isWindowsPath(root) ? rest.replaceAll('\\', '/') : rest
}

/** The parts to show for a file: from the project folder, or the whole path outside of it. */
export const breadcrumbs = (root: string, path: string): string[] =>
  pathParts(relativePath(root, path) ?? path)

/** The path and every folder above it, nearest first, without the Unix root. */
export function selfAndParents(path: string): string[] {
  const found: string[] = []
  for (let end = path.length; end > 0; end = lastSeparator(path, end - 1)) {
    found.push(path.slice(0, end))
  }
  return found
}

/**
 * A path from somewhere else (a language server) at or below the project folder, spelled like
 * the project's own paths, so that one file has one tab. Anything else stays as it is.
 */
export function inRootSpelling(root: string, path: string): string {
  const below = relativePath(root, path)
  if (below !== null) return childPath(root, below)
  return isSamePath(root, path) ? root : path
}

/** A path with the home folder written as "~", for display. */
export function tildePath(path: string, home: string): string {
  if (isSamePath(path, home)) return '~'
  const below = relativePath(home, path)
  return below === null ? path : childPath(`~${separatorOf(home)}`, below)
}

/**
 * The `file:` URI of a path. Every character that is not plain is escaped, so that the URI
 * stands for the path under any reading. The colon of a drive stays.
 */
export function fileUri(path: string): string {
  const [first = '', ...rest] = pathParts(path)
  const tail = rest.map(encodeURIComponent)
  if (!isWindowsPath(path)) return `file://${[encodeURIComponent(first), ...tail].join('/')}`
  // \\server\share: the server is the host of the URI.
  if (/^[\\/]{2}/.test(path)) return `file://${tail.slice(1).join('/')}`
  return `file:///${[first.toUpperCase(), ...tail].join('/')}`
}

/**
 * The path of a `file:` URI, however its characters are escaped; null for anything else. A drive
 * (`file:///c%3A/x`, as VS Code's servers write it) and a share become Windows paths.
 */
export function pathOfFileUri(uri: string): string | null {
  if (!uri.startsWith('file://')) return null
  let text: string
  try {
    text = decodeURIComponent(uri.slice('file://'.length).replace(/^localhost(?=\/)/, ''))
  } catch {
    return null
  }
  const drive = /^\/([A-Za-z]):(?=\/|$)/.exec(text)
  if (drive) {
    const [whole, letter = ''] = drive
    return `${letter.toUpperCase()}:${text.slice(whole.length).replaceAll('/', '\\') || '\\'}`
  }
  if (text.startsWith('/')) return text
  return text === '' ? null : `\\\\${text.replaceAll('/', '\\')}`
}
