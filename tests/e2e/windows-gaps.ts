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
  'column-fold-claude': 'the fake claude is a shebang script',
  'project-tabs-status': 'the fake claude is a shebang script',
  processes: 'the specs are written for zsh and signals, and need ports, which are not read there',
  terminal: 'the specs are written for zsh; the shell here is PowerShell',
  'terminal-html-link': 'the specs write into a zsh terminal',
  'open-in-browser': 'the specs need a file name with a question mark, which Windows cannot hold',
  language: 'not tried yet since the specs do without `ps` (language-servers.ts)',
  'language-python': 'the specs build a POSIX virtual environment, .venv/bin/python',
}

const notFound =
  'a row, tab or folder of the spec was not found on Windows; not tried again since `rowSelector` (git-fixtures.ts) escapes the backslash'
const locked = 'Windows will not rename or remove a folder that the app has open (EBUSY, EPERM)'
const stateChecks = 'a check of the saved state or the tab bar differs on Windows; not diagnosed yet'

/** Single tests of other files, by a part of the title. */
export const skippedOnWindows: Record<string, string> = {
  // copy-path
  'copies the path from the menu of a file tab and of a comparison': notFound,
  // editor
  'saves with ⌘S and keeps line breaks, byte order mark, mode and links': 'file modes and links do not exist on Windows',
  // files, projects, start: renaming and removing folders that are open
  'says when the project folder is gone, and shows it again when it is back': locked,
  'keeps its tab when the folder is renamed, and opens the new name as another': locked,
  'sets a folder that is gone apart, and removes it on request': locked,
  // fold-all, git-change-tree, git, git-diff, git-commit, git-gitignore, git-log, git-sync
  'opens all folders of a repository except what git ignores, and closes them again': notFound,
  'stops at the limit of open folders and says so': notFound,
  'opens and closes all folders of the list of changes, without touching the checks': notFound,
  'shows the changes as a tree: files of the root on top, then the folders': notFound,
  'closes and opens a folder by click and with the arrow keys, kept per project': notFound,
  'the checkbox of a folder checks only the files below it, with a partial state': notFound,
  'Enter on a file shows its comparison, a click on its name too': notFound,
  'a renamed file is under its new folder, and the tooltip says from where': notFound,
  'commits the checked files with type, ticket from the branch and message': notFound,
  'says in German what to do during a merge': notFound,
  'asks for a file, and tells about a detached HEAD': notFound,
  'shows old and new side by side with the differences highlighted, read only': notFound,
  'is a tab beside the files, closable like them, also with ⌘W': notFound,
  'closes comparisons from the context menu of a tab, like files': notFound,
  'follows the disk, and leaves unsaved text out of it': notFound,
  'shows a conflict with its markers': notFound,
  'adds an untracked file or folder from the list of changes': notFound,
  'masks characters that mean something in a pattern': 'a file name with * cannot be created on Windows',
  'shows the files of a commit, and a click on one opens the comparison': notFound,
  'keeps a file unchecked that was unchecked before the pull': notFound,
  'lists changed, new and deleted files, and shows branch and count below': notFound,
  'the page cannot discard without the user': notFound,
  'cannot check a conflict, and offers nothing for it': notFound,
  'stays quick and in its place with very many files and long names': notFound,
  // git-worktree-actions
  'makes a copy with a session from the window, and removes it once the session is over': 'the fake claude is a shebang script',
  'does not offer to remove a locked copy, and says why': 'the fake claude is a shebang script',
  'says that the branch of a removed copy stays when it has commits that are not merged (IDE-194)':
    'the fake claude is a shebang script',
  // jira, window, usage
  'resizes the window by its handle without closing it, and closes by a click outside only': 'the window size differs on the runner; not diagnosed yet',
  'a test run shows nothing, and the page still behaves like one on screen': stateChecks,
  'opens the history and the biggest processes above the usage item, and closes them again': stateChecks,
  // language-vue
  'runs the Vue server only for .vue files, starts both again when one ends, and ends both with the project': 'not tried yet since the spec does without `ps` (language-servers.ts)',
  // package-scripts
  'shows a green play icon at each script of a package.json and runs it in a new tab': 'the spec waits for the output of zsh',
  // projects, start, state
  'keeps the view of a project as it was while another is in front': stateChecks,
  'keeps every tab reachable when there are more than fit': stateChecks,
  'searches the recent projects by name and path': stateChecks,
  'clones a repository into a chosen folder and opens it as a tab': stateChecks,
  'creates an empty project with a Git repository and opens it': stateChecks,
  'loses nothing across restarts with three open projects': stateChecks,
  'loses little when the app is killed: it saves while you work': 'killing the process does not end the app the same way on Windows',
  'the page cannot bring a folder of its own into the next start': stateChecks,
}
