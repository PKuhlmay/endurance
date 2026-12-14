import { pathParts } from '../../../../shared/paths'

/** The path of a `file:` URI, as a server spells it; null for anything else. */
export { pathOfFileUri as pathOfUri } from '../../../../shared/paths'

/** Whether the path is inside a `node_modules` folder, which belongs to its packages. */
export const isInNodeModules = (path: string): boolean => pathParts(path).includes('node_modules')
