import { selfAndParents } from '../../../shared/paths'

/** Whether git ignores a path: itself, or a folder above it (git lists such a folder once). */
export function isIgnoredPath(ignored: ReadonlySet<string>, path: string): boolean {
  return ignored.size > 0 && selfAndParents(path).some((each) => ignored.has(each))
}
