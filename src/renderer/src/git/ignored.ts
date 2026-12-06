/** Whether git ignores a path: itself, or a folder above it (git lists such a folder once). */
export function isIgnoredPath(ignored: ReadonlySet<string>, path: string): boolean {
  if (ignored.size === 0) return false
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (ignored.has(path.slice(0, end))) return true
    if (end === 1) break
  }
  return false
}
