import type { Readable, Writable } from 'node:stream'

/**
 * What the language domain needs of the process of a server: its three streams, its end, and a way
 * to end it. A `ChildProcess` is one (a native server such as sourcekit-lsp, and the tests'
 * servers); a script server runs in a utility process, which has no standard input, and is one
 * through `utility-process.ts`.
 */
export interface ServerProcess {
  readonly stdin: Pick<Writable, 'write' | 'on'>
  readonly stdout: Pick<Readable, 'on'>
  readonly stderr: Pick<Readable, 'on'>
  once(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  once(event: 'close', listener: () => void): unknown
  kill(signal?: NodeJS.Signals): unknown
}

/** In front of the server's label in the name of its utility process; the memory view finds it by this. */
export const serverNamePrefix = 'Endurance '

/**
 * The arguments of a script server with `--pipe=<path>` where it said `--stdio`: the library
 * under every server (vscode-languageserver) then connects to the pipe that the main process
 * listens on, instead of using standard input and output, which a utility process does not have.
 */
export function pipeArguments(args: readonly string[], pipe: string): string[] {
  const replaced = args.map((arg) => (arg === '--stdio' ? `--pipe=${pipe}` : arg))
  return replaced.some((arg) => arg.startsWith('--pipe=')) ? replaced : [...replaced, `--pipe=${pipe}`]
}
