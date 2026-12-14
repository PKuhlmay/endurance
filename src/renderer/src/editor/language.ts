import { Compartment } from '@codemirror/state'

/**
 * What the language server adds to the state of a file (the plugin of the LSP client). Empty
 * until the file is shown and its server is connected, and empty again when it is not shown.
 */
export const languageSupport = new Compartment()

/**
 * The `file:` URI of a path, as the UI spells it. How a server spells it back does not matter:
 * the main process maps the URIs of what it reports to this spelling.
 */
export { fileUri } from '../../../shared/paths'
