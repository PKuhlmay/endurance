/**
 * What the Python server (pyright) needs from the app: the interpreter of the project's virtual
 * environment, handed over as settings. pyright asks that interpreter where the installed
 * packages are; without one it asks the `python` on the PATH, which knows none of them.
 */
import { createHash } from 'node:crypto'
import { realpath as realpathCallback } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileChangeType, type ForwarderOptions } from './scss'

const realpath = promisify(realpathCallback)

type Json = Record<string, unknown>

export type InterpreterSource = 'settings' | 'venv' | 'poetry'

export interface PythonInterpreter {
  /** The executable. For a virtual environment this is the one inside of it, not its target. */
  path: string
  source: InterpreterSource
}

export interface DetectionOptions {
  /** The user's home folder. */
  home?: string
  /** The folders in which Poetry keeps the environments that it makes outside of the project. */
  poetryCaches?: readonly string[]
}

/** Folders of a project that can be a virtual environment, in the order they are tried. */
export const environmentFolders: readonly string[] = ['.venv', 'venv', 'env', '.env']

/** The settings of the Python extension of VS Code, newest name first. */
const interpreterSettings: readonly string[] = ['python.defaultInterpreterPath', 'python.pythonPath']

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** More than any settings file or manifest of a real project. */
const maxConfigBytes = 256 * 1024

/**
 * The text of a configuration file of the project, or null if it is not a regular file, is too
 * large, or cannot be read. A project from somewhere else may put a FIFO there, which would
 * wait for good when it is opened, or a file that is huge (IDE-131). Asynchronous, so that
 * neither holds up the main process.
 */
async function readConfigFile(path: string): Promise<string | null> {
  try {
    const stats = await stat(path)
    return stats.isFile() && stats.size <= maxConfigBytes ? await readFile(path, 'utf8') : null
  } catch {
    return null
  }
}

/**
 * The text of a JSON file with comments and trailing commas, as `settings.json` usually is, as
 * plain JSON. It only has to be right for such a file: a `//` inside of a string stays.
 */
function stripJsonComments(text: string): string {
  let result = ''
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index)
    const next = text.charAt(index + 1)
    if (char === '"') {
      let end = index + 1
      while (end < text.length && text.charAt(end) !== '"') end += text.charAt(end) === '\\' ? 2 : 1
      result += text.slice(index, end + 1)
      index = end
    } else if (char === '/' && next === '/') {
      while (index < text.length && text.charAt(index) !== '\n') index++
      result += '\n'
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', index + 2)
      index = end < 0 ? text.length : end + 1
    } else {
      result += char
    }
  }
  return dropTrailingCommas(result)
}

/** The JSON text without a comma in front of a closing brace or bracket; strings stay as they are. */
function dropTrailingCommas(text: string): string {
  let result = ''
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index)
    if (char === '"') {
      let end = index + 1
      while (end < text.length && text.charAt(end) !== '"') end += text.charAt(end) === '\\' ? 2 : 1
      result += text.slice(index, end + 1)
      index = end
    } else if (char === ',') {
      let next = index + 1
      while (/\s/.test(text.charAt(next))) next++
      if (text.charAt(next) !== '}' && text.charAt(next) !== ']') result += char
    } else {
      result += char
    }
  }
  return result
}

/** The interpreter named in `.vscode/settings.json`, if it names a file that is there. */
async function fromEditorSettings(projectRoot: string, home: string): Promise<string | null> {
  const text = await readConfigFile(join(projectRoot, '.vscode', 'settings.json'))
  if (text === null) return null
  let settings: unknown
  try {
    settings = JSON.parse(stripJsonComments(text))
  } catch {
    return null
  }
  if (typeof settings !== 'object' || settings === null) return null
  for (const key of interpreterSettings) {
    const value = (settings as Json)[key]
    // A bare program name ("python3") is what pyright takes without being told anyway.
    if (typeof value !== 'string' || !/[\\/]/.test(value) && !value.startsWith('~')) continue
    const expanded = value
      .replaceAll('${workspaceFolder}', projectRoot)
      .replace(/^~(?=[\\/]|$)/, home)
    // `resolve` also settles the separators: on Windows a setting mixes "/" with "\".
    const path = resolve(projectRoot, expanded)
    if (await isFile(path)) return path
  }
  return null
}

/** The interpreter of the first folder of the project that is a virtual environment. */
async function fromEnvironmentFolder(projectRoot: string): Promise<string | null> {
  // An environment made on Windows has `Scripts/python.exe`, not `bin/python`.
  const executables =
    process.platform === 'win32'
      ? [join('Scripts', 'python.exe'), join('bin', 'python'), join('bin', 'python3')]
      : [join('bin', 'python'), join('bin', 'python3')]
  for (const folder of environmentFolders) {
    for (const executable of executables) {
      const path = join(projectRoot, folder, executable)
      if (await exists(path)) return path
    }
  }
  return null
}

/** The `name` of a section of a TOML file, which is all that is needed of it here. */
function tomlName(text: string, section: string): string | null {
  const start = text.search(new RegExp(`^\\[${section.replace('.', '\\.')}\\]\\s*$`, 'm'))
  if (start < 0) return null
  const rest = text.slice(start).split('\n').slice(1)
  for (const line of rest) {
    if (line.trimStart().startsWith('[')) return null
    const match = /^\s*name\s*=\s*["']([^"']+)["']/.exec(line)
    if (match) return match[1] ?? null
  }
  return null
}

/**
 * Poetry keeps the environment of a project outside of it, as `<name>-<hash>-py<version>`: the
 * name in lower case with a few characters replaced (at most 42), the first 8 characters of the
 * URL-safe base64 of the SHA-256 of the real path of the project. A project with several Python
 * versions has several; the highest wins.
 */
async function fromPoetry(projectRoot: string, caches: readonly string[]): Promise<string | null> {
  const manifest = await readConfigFile(join(projectRoot, 'pyproject.toml'))
  if (manifest === null) return null
  let real: string
  try {
    // Not fs/promises: its native realpath expands Windows 8.3 names (RUNNER~1), which changes the
    // hash; the callback one resolves like realpathSync did before IDE-131.
    real = await realpath(projectRoot)
  } catch {
    return null
  }
  const name = tomlName(manifest, 'tool.poetry') ?? tomlName(manifest, 'project')
  if (name === null) return null
  const sanitized = name.toLowerCase().replace(/[ $`!*@"\\\r\n\t]/g, '_').slice(0, 42)
  const hash = createHash('sha256').update(real).digest('base64url').slice(0, 8)
  const prefix = `${sanitized}-${hash}-py`
  for (const cache of caches) {
    let entries: string[]
    try {
      entries = await readdir(cache)
    } catch {
      continue
    }
    const versions = entries
      .filter((entry) => entry.startsWith(prefix))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    for (const entry of versions) {
      const path = join(cache, entry, 'bin', 'python')
      if (await exists(path)) return path
    }
  }
  return null
}

/**
 * The interpreter that the project means, from what it says itself: the editor settings of the
 * project first, then an environment folder in it (what `python -m venv`, `virtualenv` and uv
 * make, and Poetry with `virtualenvs.in-project`), then Poetry's own cache. A `venv` in
 * `pyrightconfig.json` or `pyproject.toml` is pyright's to read; it goes before what is found here.
 */
export async function findInterpreter(
  projectRoot: string,
  options: DetectionOptions = {},
): Promise<PythonInterpreter | null> {
  const home = options.home ?? homedir()
  const caches = options.poetryCaches ?? [
    join(home, 'Library', 'Caches', 'pypoetry', 'virtualenvs'),
    join(home, '.cache', 'pypoetry', 'virtualenvs'),
  ]
  const settings = await fromEditorSettings(projectRoot, home)
  if (settings !== null) return { path: settings, source: 'settings' }
  const venv = await fromEnvironmentFolder(projectRoot)
  if (venv !== null) return { path: venv, source: 'venv' }
  const poetry = await fromPoetry(projectRoot, caches)
  if (poetry !== null) return { path: poetry, source: 'poetry' }
  return null
}

/**
 * Whether a change to this path (relative to the project) can matter to pyright: a Python file
 * or stub that is not in an environment, a cache or a hidden folder (`.venv`, `.git`, `.tox`),
 * which pyright leaves out of the project as well. Packages that get installed are not watched.
 */
export function isPythonPath(relative: string): boolean {
  if (!/\.pyi?$/i.test(relative)) return false
  return !relative
    .split('/')
    .slice(0, -1)
    .some((part) => part.startsWith('.') || ignoredFolders.has(part))
}

const ignoredFolders: ReadonlySet<string> = new Set(['node_modules', '__pycache__', 'site-packages'])

/**
 * pyright watches no files (the UI's client does not offer to), so what the file tree's watcher
 * sees is sent to it (`createWatchedFilesForwarder`). Found with 1.1.414 and a real project
 * (`tests/unit/language-pyright.test.ts`): "changed" does not make it find a new module, while
 * "created" makes it read a file again, whether the file is new or not. A file that the editor
 * has open stays as the editor has it.
 */
export const pythonWatchOptions: Pick<ForwarderOptions, 'matches' | 'closedFileChanges'> = {
  matches: isPythonPath,
  closedFileChanges: (uri) => [{ uri, type: fileChangeType.created }],
}

/**
 * What pyright asks for with `workspace/configuration`: `python` (which interpreter) and
 * `python.analysis`, and `pyright`, which it wants as an object too. Without `pythonPath` it
 * asks the `python` on the PATH.
 */
export async function pyrightSettings(projectRoot: string, options: DetectionOptions = {}): Promise<Json> {
  const interpreter = await findInterpreter(projectRoot, options)
  return {
    python: {
      ...(interpreter ? { pythonPath: interpreter.path } : {}),
      analysis: {
        // Like the other servers: what is open is checked, not every file of the project.
        diagnosticMode: 'openFilesOnly',
        autoSearchPaths: true,
        useLibraryCodeForTypes: true,
      },
    },
    pyright: {},
  }
}
