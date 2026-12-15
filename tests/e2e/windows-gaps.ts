// The specs that do not run on Windows yet (IDE-122), and why. Every entry is a gap there: what
// the spec covers is not checked on that system. `playwright.config.ts` leaves them out on
// Windows only; the macOS and Linux runs have all of them.

/** Whole spec files, by name without `.spec.ts`. */
export const ignoredOnWindows: Record<string, string> = {
  claude: 'the fake claude is a shebang script, and the specs wait for a zsh tab',
  'claude-indicators': 'the fake claude is a shebang script',
  'claude-notifications': 'the fake claude is a shebang script',
  'claude-resume': 'the fake claude is a shebang script',
  'claude-status': 'the fake claude is a shebang script',
  'claude-worktree': 'the fake claude is a shebang script',
  'project-tabs-status': 'the fake claude is a shebang script',
  terminal: 'the specs are written for zsh; the shell here is PowerShell',
  'terminal-html-link': 'the specs write into a zsh terminal',
  'open-in-browser': 'the specs need a file name with a question mark, which Windows cannot hold',
  language: 'the specs list the processes with `ps -axo`',
  'language-python': 'the specs build a POSIX virtual environment, .venv/bin/python',
}

/** Single tests of other files, by a part of the title. */
export const skippedOnWindows: Record<string, string> = {}
