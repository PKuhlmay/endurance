import { currentPlatform, type Platform } from '../platform'

/** What a key sends in place of what xterm.js would, or null to leave it to xterm.js. */
export type TerminalKeys = (
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>,
) => string | null

/**
 * ⌥← and ⌥→ jump a word, and on a system without a Mac's option key Strg+← and Strg+→. xterm.js 6
 * sends `CSI 1;3D` and `CSI 1;3C` for the first, which zsh does not bind; these are the `ESC b`
 * and `ESC f` that shells and `claude` understand.
 */
export function wordJump(
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>,
  platform: Platform = currentPlatform(),
): string | null {
  const { key, altKey, metaKey, ctrlKey, shiftKey } = event
  const jumping = platform === 'darwin' ? altKey && !ctrlKey : ctrlKey && !altKey
  if (!jumping || metaKey || shiftKey) return null
  if (key === 'ArrowLeft') return '\x1bb'
  return key === 'ArrowRight' ? '\x1bf' : null
}

/**
 * Shift+Enter starts a new line in claude. A terminal sends the same for it as for Enter, which
 * would submit. claude takes ESC CR as a new line; its `/terminal-setup` makes Shift+Enter send
 * that in terminals such as the one of VS Code. xterm.js already sends it for ⌥Enter.
 */
export const newLineKey: TerminalKeys = ({ key, altKey, metaKey, ctrlKey, shiftKey }) =>
  key === 'Enter' && shiftKey && !altKey && !metaKey && !ctrlKey ? '\x1b\r' : null

/**
 * Where Strg+C interrupts the program, copying and pasting in a terminal are Strg+Umschalt+C and
 * Strg+Umschalt+V. On a Mac ⌘C and ⌘V do that, and the terminal never sees them. Windows also
 * pastes with plain Strg+V, as its own terminal does; claude pastes an image with Alt+V there.
 */
export function clipboardKey(
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>,
  platform: Platform = currentPlatform(),
): 'copy' | 'paste' | null {
  if (platform === 'darwin') return null
  if (!event.ctrlKey || event.altKey || event.metaKey) return null
  const key = event.key.toLowerCase()
  if (key === 'v') return event.shiftKey || platform === 'win32' ? 'paste' : null
  return key === 'c' && event.shiftKey ? 'copy' : null
}
