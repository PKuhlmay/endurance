import { realpath, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { message } from '../../shared/i18n'
import { tildePath } from '../../shared/paths'
import { startChannels, type NewProjectResult, type RecentProject } from '../../shared/start'
import type { MainContext } from '../domain'
import type { Env } from '../environment/shell-env'
import { createLimit } from '../git/limit'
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
  /** The native question whether to trust a folder (IDE-130); true if the user said yes. */
  askTrust: (root: string) => Promise<boolean>
}

export interface StartHandlers {
  /** For quitting the app: stops a running clone and removes what it has made. */
  dispose(): void
}

const isString = (value: unknown): value is string => typeof value === 'string'

/** How many folders of the start view are asked for their branch at the same time. */
const maxParallelBranches = 4

/** The clone that is under way. `job` is null until git has what it needs to start. */
interface CloneRun {
  cancelled: boolean
  job: CloneJob | null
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
    askTrust,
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
        displayPath: tildePath(root, homeDir),
        openedAt,
        exists: await isThere(root),
      })),
    )

  /** Up to a hundred folders are on the list: not a git process for each of them at once (IDE-180). */
  const limitBranches = createLimit(maxParallelBranches)

  async function recentBranches(): Promise<Record<string, string>> {
    const found = await Promise.all(
      recent.entries().map(async ({ root }): Promise<[string, string][]> => {
        const branch = (await isThere(root)) ? await limitBranches(() => readBranch(root)) : null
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

  /**
   * Opens a folder that this domain has just made for the user. A new project is trusted, the
   * user made it. A clone is somebody else's code: it gets the question (IDE-130), also if the
   * path was trusted before: trust hangs on the path, and the folder that was there is gone.
   */
  async function openMade(folder: string, own: boolean): Promise<NewProjectResult> {
    try {
      // Before the project is reported, so that nothing sees the clone as trusted for a moment.
      if (!own) projects.revoke(await realpath(folder))
      const opened = await projects.open(folder)
      if (opened.trusted === true) return { status: 'opened', project: opened }
      if (own || (await askTrust(opened.root))) projects.trust(opened.root)
      const project = projects.list().find(({ id }) => id === opened.id) ?? opened
      return { status: 'opened', project }
    } catch (error) {
      console.error(error)
      return failure(message('start.main.notOpened', { folder }), errorText(error))
    }
  }

  async function chooseCloneFolder(): Promise<string | null> {
    if (choosing) return null
    choosing = true
    try {
      const chosen = await chooseCloneParent()
      if (chosen === null) return null
      cloneParent = chosen
      return tildePath(chosen, homeDir)
    } finally {
      choosing = false
    }
  }

  async function clone(address: string, folderName: string): Promise<NewProjectResult> {
    if (cloning !== null) return failure(message('start.main.cloneRunning'))
    const url = address.trim()
    const problem = cloneAddressProblem(url) ?? folderNameProblem(folderName)
    if (problem !== null) return failure(problem)
    const parent = cloneParent
    if (parent === null) return failure(message('start.main.chooseFolderFirst'))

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
      return await openMade(target, false)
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
      return made.status === 'created' ? await openMade(folder, true) : made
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
