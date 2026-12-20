import { baseName, pathParts } from '../../shared/paths'
import { t } from '../i18n'

/** On a Mac, Electron's helpers run from the Frameworks folder of the app bundle and have "Helper" in the name. */
const helperPattern = /\/Contents\/Frameworks\/.*Helper/
/** Elsewhere they are the app's own binary, started with the type of the Chromium process. */
const chromiumTypePattern = /(?:^|\s)--type=(?:zygote|renderer|gpu-process|utility|broker|ppapi)(?:\s|$)/
const typePattern = /(?:^|\s)--type=(\S+)/
const subTypePattern = /(?:^|\s)--utility-sub-type=(\S+)/
const appBinary = '/Contents/MacOS/'

/** Only Windows quotes the program, starts it at a drive or a share, or names it with its ending. */
const windowsCommand = /^(?:"|\\|[a-z]:[\\/]|[^\s"]+\.exe(?:\s|$))/i
/** Without quotes a path with spaces goes up to the ending. */
const windowsProgram = /^(?:"([^"]*)"|(.*?\.exe)(?=\s|$)|(\S+))/i
/** The app itself, installed or in development. */
const ownWindowsBinary = /^(?:endurance|electron)$/i

/** A script called this says nothing: the folder of the package says more. */
const emptyScriptNames = new Set(['index', 'main', 'cli', 'bin', 'run'])
/** Folders that hold the script inside of a package. */
const innerFolders = new Set(['lib', 'bin', 'dist', 'src', 'build', 'out', 'esm', 'cjs', 'bundle'])
/** Options of node that take the next word as their value; the script is not that word. */
const optionsWithValue = new Set(['-r', '--require', '--import', '--loader', '-e', '--eval', '-p', '--print'])

function helperName(type: string, command: string): string {
  if (type === 'renderer') return t('usage.name.window')
  if (type === 'gpu-process') return t('usage.name.graphics')
  if (type !== 'utility') return t('usage.name.namedService', { name: type })
  const subType = subTypePattern.exec(command)?.[1]
  if (subType === undefined) return t('usage.name.service')
  if (subType.startsWith('network.')) return t('usage.name.network')
  return t('usage.name.namedService', { name: subType.split('.')[0] ?? subType })
}

/** Case does not count for the names that are compared, nor does the ending. */
function splitWindows(command: string): { executable: string; args: string[] } {
  const match = windowsProgram.exec(command)
  const program = baseName((match?.[1] ?? match?.[2] ?? match?.[3] ?? '').replace(/^\\\?\?\\/, ''))
  const name = program.replace(/\.exe$/i, '')
  const words = command.slice(match?.[0].length ?? 0).match(/(?:"[^"]*"|[^\s"])+/g) ?? []
  const args = words.map((word) => word.replaceAll('"', ''))
  // Without a type, the app's binary runs a script as node does (ELECTRON_RUN_AS_NODE).
  const runsScript = ownWindowsBinary.test(name) && /\.[cm]?js$/i.test(scriptOf(args) ?? '')
  if (runsScript) return { executable: 'node', args }
  return { executable: /^(?:claude|node)$/i.test(name) ? name.toLowerCase() : name, args }
}

/** The program and its arguments. Inside an app bundle the program's name may have spaces. */
function split(command: string): { executable: string; args: string[] } {
  if (windowsCommand.test(command)) return splitWindows(command)
  const bundled = command.lastIndexOf(appBinary)
  if (bundled >= 0) {
    const rest = command.slice(bundled + appBinary.length)
    const end = rest.search(/ [-/]/)
    if (end < 0) return { executable: rest, args: [] }
    return { executable: rest.slice(0, end), args: rest.slice(end).trim().split(/\s+/) }
  }
  const [executable = '', ...args] = command.trim().split(/\s+/)
  return { executable: baseName(executable).replace(/^-/, ''), args }
}

function scriptOf(args: readonly string[]): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    if (optionsWithValue.has(arg)) index += 1
    else if (!arg.startsWith('-')) return arg
  }
  return undefined
}

/** "vtsls.js", or the package for a script like `lib/cli.mjs` that says nothing by itself. */
function scriptLabel(script: string): string {
  const file = baseName(script)
  const stem = file.replace(/\.[^.]+$/, '')
  if (!emptyScriptNames.has(stem)) return file
  const folders = pathParts(script).slice(0, -1)
  const named = folders.reverse().find((folder) => folder !== '' && !innerFolders.has(folder))
  return named ?? file
}

/**
 * What a process is, in the user's words, from its command line: Electron's helpers by their
 * type, Claude sessions, shells, node programs by their script, anything else by its program.
 */
/** Whether this command line is one of Electron's own helper processes. */
export function isElectronHelper(command: string): boolean {
  return helperPattern.test(command) || chromiumTypePattern.test(command)
}

export function processName(command: string, isMain: boolean): string {
  if (isMain) return t('usage.group.main')
  const helper = isElectronHelper(command)
  const type = helper ? typePattern.exec(command)?.[1] : undefined
  if (type !== undefined) return helperName(type, command)

  const { executable, args } = split(command)
  if (executable === 'claude') return t('usage.name.claude')
  // Electron's own binary without a type runs a script (ELECTRON_RUN_AS_NODE), as node does:
  // the language servers do, and the name of the app would hide which one it is (IDE-147).
  const ownBinary = command.includes(appBinary) || ownWindowsBinary.test(executable)
  const runsScript = ownBinary && /\.[cm]?js$/i.test(scriptOf(args) ?? '')
  if (executable === 'node' || helper || runsScript) {
    // A relative path does not show that it is one of Windows.
    const script = scriptOf(args)?.replaceAll('\\', '/')
    if (script === undefined) return 'node'
    if (script.includes('/claude-code/')) return t('usage.name.claude')
    return `node (${scriptLabel(script)})`
  }
  return executable === '' ? t('usage.popover.process') : executable
}
