import { realpath, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { startChannels, type NewProjectResult, type RecentProject } from '../../shared/start'
import type { MainContext } from '../domain'
import type { Env } from '../environment/shell-env'
import { cloneAddressProblem, folderNameProblem } from './checks'
import { startClone, type CloneJob } from './clone'
import { createRepository } from './new-project'
import type { RecentProjects } from './recent'
import { errorText, failure } from './target'

export interface StartOptions {
  recent: RecentProjects
  homeDir: string
  now: () => number
  readBranch: (folder: string) => Promise<string | null>
  /** The user environment, for git. */
  environment: () => Promise<Readonly<Env>>
  /** The folder to clone into, as the user chose it; null if cancelled. */
  chooseCloneParent: () => Promise<string | null>
  /** The folder to create, as the user named it; null if cancelled. */
  chooseNewProject: () => Promise<string | null>
}

export interface StartHandlers {
  /** For quitting the app: stops a running clone and removes what it has made. */
  dispose(): void
}

const isString = (value: unknown): value is string => typeof value === 'string'

/** The clone that is under way. `job` is null until git has what it needs to start. */
interface CloneRun {
  cancelled: boolean
  job: CloneJob | null
}

function withTilde(path: string, homeDir: string): string {
  if (path === homeDir) return '~'
  const below = join(homeDir, '/')
  return path.startsWith(below) ? `~/${path.slice(below.length)}` : path
}

/** Whether `openAllowed` would accept the root: still a folder, reached without a link. */
async function isThere(root: string): Promise<boolean> {
  try {
    return (await realpath(root)) === root && (await stat(root)).isDirectory()
  } catch {
    return false
  }
}

export function registerStartHandlers(
  { ipc, projects, send }: Pick<MainContext, 'ipc' | 'projects' | 'send'>,
  {
    recent,
    homeDir,
    now,
    readBranch,
    environment,
    chooseCloneParent,
    chooseNewProject,
  }: StartOptions,
): StartHandlers {
  // The list is only written here, from projects that were opened. That is what makes it safe
  // to let the UI open what is on it.
  for (const { root } of recent.entries()) projects.allow(root)
  projects.onDidOpen(({ root }) => {
    recent.add(root, now())
    projects.allow(root)
  })

  const listRecent = (): Promise<RecentProject[]> =>
    Promise.all(
      recent.entries().map(async ({ root, openedAt }) => ({
        root,
        name: basename(root) || root,
        displayPath: withTilde(root, homeDir),
        openedAt,
        exists: await isThere(root),
      })),
    )

  async function recentBranches(): Promise<Record<string, string>> {
    const found = await Promise.all(
      recent.entries().map(async ({ root }): Promise<[string, string][]> => {
        const branch = (await isThere(root)) ? await readBranch(root) : null
        return branch === null ? [] : [[root, branch]]
      }),
    )
    return Object.fromEntries(found.flat())
  }

  // The UI never names a folder to create things in: the user does, in a native dialog.
  let cloneParent: string | null = null
  let choosing = false
  let cloning: CloneRun | null = null
  let creating = false

  /** Opens a folder that this domain has just made for the user. */
  async function openMade(folder: string): Promise<NewProjectResult> {
    try {
      return { status: 'opened', project: await projects.open(folder) }
    } catch (error) {
      console.error(error)
      return failure(
        `Das Projekt wurde angelegt, konnte aber nicht geöffnet werden: ${folder}`,
        errorText(error),
      )
    }
  }

  async function chooseCloneFolder(): Promise<string | null> {
    if (choosing) return null
    choosing = true
    try {
      const chosen = await chooseCloneParent()
      if (chosen === null) return null
      cloneParent = chosen
      return withTilde(chosen, homeDir)
    } finally {
      choosing = false
    }
  }

  async function clone(address: string, folderName: string): Promise<NewProjectResult> {
    if (cloning !== null) return failure('Es wird gerade schon ein Projekt geklont.')
    const url = address.trim()
    const problem = cloneAddressProblem(url) ?? folderNameProblem(folderName)
    if (problem !== null) return failure(problem)
    const parent = cloneParent
    if (parent === null) return failure('Bitte wähle zuerst einen Zielordner.')

    const run: CloneRun = { cancelled: false, job: null }
    cloning = run
    try {
      const env = await environment()
      if (run.cancelled) return { status: 'cancelled' }
      const target = join(parent, folderName)
      run.job = startClone({
        address: url,
        target,
        env,
        onProgress: (progress) => send(startChannels.cloneProgress, progress),
      })
      const outcome = await run.job.done
      if (outcome.status !== 'cloned') return outcome
      // One choice in the dialog gives the UI access to one new folder.
      if (cloneParent === parent) cloneParent = null
      return await openMade(target)
    } finally {
      cloning = null
    }
  }

  function cancelClone(): void {
    if (cloning === null) return
    cloning.cancelled = true
    cloning.job?.cancel()
  }

  async function createProject(): Promise<NewProjectResult> {
    if (creating) return { status: 'cancelled' }
    creating = true
    try {
      const folder = await chooseNewProject()
      if (folder === null) return { status: 'cancelled' }
      const made = await createRepository(folder, await environment())
      return made.status === 'created' ? await openMade(folder) : made
    } finally {
      creating = false
    }
  }

  ipc.handle(startChannels.listRecent, [], listRecent)
  ipc.handle(startChannels.recentBranches, [], recentBranches)
  ipc.handle(startChannels.removeRecent, [isString], (root) => recent.remove(root))
  ipc.handle(startChannels.chooseCloneFolder, [], chooseCloneFolder)
  ipc.handle(startChannels.clone, [isString, isString], clone)
  ipc.handle(startChannels.cancelClone, [], cancelClone)
  ipc.handle(startChannels.createProject, [], createProject)

  return {
    dispose() {
      if (cloning === null) return
      cloning.cancelled = true
      cloning.job?.abandon()
    },
  }
}
