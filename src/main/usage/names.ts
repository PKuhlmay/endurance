/** On a Mac, Electron's helpers run from the Frameworks folder of the app bundle and have "Helper" in the name. */
const helperPattern = /\/Contents\/Frameworks\/.*Helper/
/** Elsewhere they are the app's own binary, started with the type of the Chromium process. */
const chromiumTypePattern = /(?:^|\s)--type=(?:zygote|renderer|gpu-process|utility|broker|ppapi)(?:\s|$)/
const typePattern = /(?:^|\s)--type=(\S+)/
const subTypePattern = /(?:^|\s)--utility-sub-type=(\S+)/
const appBinary = '/Contents/MacOS/'

/** A script called this says nothing: the folder of the package says more. */
const emptyScriptNames = new Set(['index', 'main', 'cli', 'bin', 'run'])
/** Folders that hold the script inside of a package. */
const innerFolders = new Set(['lib', 'bin', 'dist', 'src', 'build', 'out', 'esm', 'cjs', 'bundle'])
/** Options of node that take the next word as their value; the script is not that word. */
const optionsWithValue = new Set(['-r', '--require', '--import', '--loader', '-e', '--eval', '-p', '--print'])

const lastSegment = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

function helperName(type: string, command: string): string {
  if (type === 'renderer') return 'Fenster (Renderer)'
  if (type === 'gpu-process') return 'Grafik (GPU)'
  if (type !== 'utility') return `Dienst (${type})`
  const subType = subTypePattern.exec(command)?.[1]
  if (subType === undefined) return 'Dienst'
  if (subType.startsWith('network.')) return 'Netzwerkdienst'
  return `Dienst (${subType.split('.')[0]})`
}

/** The program and its arguments. Inside an app bundle the program's name may have spaces. */
function split(command: string): { executable: string; args: string[] } {
  const bundled = command.lastIndexOf(appBinary)
  if (bundled >= 0) {
    const rest = command.slice(bundled + appBinary.length)
    const end = rest.search(/ [-/]/)
    if (end < 0) return { executable: rest, args: [] }
    return { executable: rest.slice(0, end), args: rest.slice(end).trim().split(/\s+/) }
  }
  const [executable = '', ...args] = command.trim().split(/\s+/)
  return { executable: lastSegment(executable).replace(/^-/, ''), args }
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
  const file = lastSegment(script)
  const stem = file.replace(/\.[^.]+$/, '')
  if (!emptyScriptNames.has(stem)) return file
  const folders = script.split('/').slice(0, -1)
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
  if (isMain) return 'Hauptprozess'
  const helper = isElectronHelper(command)
  const type = helper ? typePattern.exec(command)?.[1] : undefined
  if (type !== undefined) return helperName(type, command)

  const { executable, args } = split(command)
  if (executable === 'claude') return 'Claude-Sitzung'
  // Electron's own binary without a type runs a script (ELECTRON_RUN_AS_NODE), as node does.
  if (executable === 'node' || helper) {
    const script = scriptOf(args)
    if (script === undefined) return 'node'
    if (script.includes('/claude-code/')) return 'Claude-Sitzung'
    return `node (${scriptLabel(script)})`
  }
  return executable === '' ? 'Prozess' : executable
}
