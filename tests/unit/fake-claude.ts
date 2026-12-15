/**
 * A fake `claude` for the tests of the Claude sessions: a file that `findClaude` takes for the
 * program. Nothing runs it. On Windows it is a `claude.cmd` (IDE-122), the script that npm
 * writes; elsewhere an executable `claude`.
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/** The name of the file, as `findClaude` looks for it on this system. */
export const claudeFile = process.platform === 'win32' ? 'claude.cmd' : 'claude'

/** Writes the fake into `folder` (made if needed) and returns its path. */
export function writeFakeClaude(folder: string, mode = 0o755): string {
  mkdirSync(folder, { recursive: true })
  const file = join(folder, claudeFile)
  writeFileSync(file, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n')
  // Windows has no permission bits to take away or to give.
  chmodSync(file, mode)
  return file
}

/** The folders as a PATH of this system. */
export const pathOf = (...folders: string[]): string => folders.join(delimiter)
