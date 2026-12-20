/**
 * Running a script of a package.json (IDE-79). The UI names the file and the script; what runs
 * is decided here, from the file as it is saved: the path is checked against the project, the
 * script has to be an entry of the file's "scripts", and the package manager comes from the
 * project's own files.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, relative, sep } from 'node:path'
import type { ProjectRegistry } from '../projects/registry'
import {
  packageManagerFromField,
  packageManagerFromLockfiles,
  scriptProgram,
  type PackageManager,
  type Program,
} from './programs'

/** A package.json is small; this keeps a huge file from being read for nothing. */
const sizeLimit = 1_000_000

/** The package manager of a package.json: its own field, else the nearest lockfile up to the root. */
async function packageManagerOf(
  manifestPath: string,
  field: unknown,
  root: string,
): Promise<PackageManager> {
  const named = packageManagerFromField(field)
  if (named) return named
  for (let folder = dirname(manifestPath); ; folder = dirname(folder)) {
    const found = packageManagerFromLockfiles(await readdir(folder).catch(() => []))
    if (found) return found
    // Never above the project: a lockfile there says nothing about this one.
    // ".." as a whole part, not a folder that only starts with the dots, such as "..cache".
    const above = relative(root, dirname(folder)).split(sep)[0] === '..'
    if (folder === root || above) break
  }
  return 'npm'
}

/**
 * The program that runs `script` of the package.json at `packageJson`, in its folder. Rejects
 * if the project is not open, the path is not a package.json inside it, the file is not valid
 * JSON, or `script` is not one of its scripts.
 */
export async function packageScriptProgram(
  projects: Pick<ProjectRegistry, 'list' | 'resolvePath'>,
  projectId: string,
  packageJson: string,
  script: string,
): Promise<Program> {
  const path = await projects.resolvePath(projectId, packageJson)
  if (basename(path) !== 'package.json') throw new Error('Not a package.json')
  // A name with a dash could be taken for an option of the package manager.
  if (script.startsWith('-')) throw new Error(`Script name is not allowed: ${script}`)
  if ((await stat(path)).size > sizeLimit) throw new Error('The package.json is too large')

  let manifest: unknown
  try {
    manifest = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    throw new Error('The package.json is not valid JSON')
  }
  const { scripts, packageManager } = (
    typeof manifest === 'object' && manifest !== null ? manifest : {}
  ) as { scripts?: unknown; packageManager?: unknown }
  if (
    typeof scripts !== 'object' ||
    scripts === null ||
    !Object.hasOwn(scripts, script) ||
    typeof (scripts as Record<string, unknown>)[script] !== 'string'
  ) {
    throw new Error(`The package.json has no script ${script}`)
  }

  const project = projects.list().find((each) => each.id === projectId)
  const root = project ? await projects.resolvePath(projectId, project.root) : dirname(path)
  const manager = await packageManagerOf(path, packageManager, root)
  return { ...scriptProgram(manager, script), cwd: dirname(path) }
}
