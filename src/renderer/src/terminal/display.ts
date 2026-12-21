/** One xterm.js terminal, apart from any component: it takes output also while not shown. */
import type { Terminal } from '@xterm/xterm'
import type { TerminalSize } from '../../../shared/terminal'
import type { TerminalKeys } from './keys'

export interface TerminalContext {
  terminal: Terminal
  /**
   * Sends to the program, in order with what the terminal itself answers. For the reply to a
   * query, call it from inside the parser handler.
   */
  send(data: string): void
}

/**
 * Adds to a terminal before any output reaches it, for example handlers for further escape
 * sequences with `terminal.parser.registerOscHandler`.
 */
export type TerminalExtension = (context: TerminalContext) => void

/** Lines of history that a terminal keeps unless its owner asks for less. */
export const defaultScrollbackLines = 10_000

/**
 * Lines of history for a Claude session (IDE-185). Claude Code redraws its interface itself and
 * keeps the history of the session, so what scrolls out of the terminal is rarely read again.
 */
export const claudeScrollbackLines = 3_000

export interface TerminalDisplayOptions {
  /** Lines of history; `defaultScrollbackLines` if not given. */
  scrollback?: number
  /** Typed or pasted text, and the answers of the terminal to queries. */
  send(data: string): void
  resize(size: TerminalSize): void
  /** A click on a path to an HTML file in the output (IDE-95). */
  openHtml(path: string): void
  extend?: TerminalExtension
  /** Keys that the program wants differently. ⌥← and ⌥→ stay as they are. */
  keys?: TerminalKeys
}

export interface TerminalDisplay {
  /** For reading; whoever owns the display feeds it with `receive`. */
  readonly terminal: Terminal
  readonly size: TerminalSize
  /** Whether the cursor is in it. */
  readonly focused: boolean
  /** Output of the program; `processed` once the terminal has taken it in. */
  receive(data: string, processed: () => void): void
  /** A line that is not from the program, for example that it has ended. */
  notice(text: string): void
  /** Puts the terminal into `container`, which has to be displayed. Opens it the first time. */
  mount(container: HTMLElement): Promise<void>
  /** A shown terminal fills its container and draws with WebGL if it can. */
  setShown(shown: boolean): void
  /** Takes the size of the container, if shown. */
  fit(): void
  /**
   * The title of the terminal or session, which its input carries in its name for screen readers
   * (IDE-166): all of them would be called the same otherwise.
   */
  setTitle(title: string): void
  focus(): void
  dispose(): void
}
