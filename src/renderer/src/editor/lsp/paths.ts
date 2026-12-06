/** The path of a `file:` URI, as a server spells it; null for anything else. */
export function pathOfUri(uri: string): string | null {
  if (!uri.startsWith('file://')) return null
  try {
    // However the server escapes a character, decoding gives it back.
    return decodeURIComponent(uri.slice('file://'.length))
  } catch {
    return null
  }
}

/** Whether the path is inside a `node_modules` folder, which belongs to its packages. */
export const isInNodeModules = (path: string): boolean => path.split('/').includes('node_modules')
