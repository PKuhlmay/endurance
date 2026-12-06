import {
  maxQueryLength,
  searchChannels,
  searchLimits,
  type ContentResult,
  type FileListResult,
  type SearchKind,
  type SearchLimits,
} from '../../shared/search'
import type { MainContext } from '../domain'
import type { Env } from '../environment/shell-env'
import { listProjectFiles, searchProjectContent, type SearchContext } from './queries'

export interface SearchDependencies {
  /** The user's environment, which is where `rg` is looked for. */
  environment: () => Promise<Readonly<Env>>
  limits?: Partial<SearchLimits>
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isQuery = (value: unknown): value is string =>
  isString(value) && value !== '' && value.length <= maxQueryLength && !/[\0\r\n]/.test(value)
const isKind = (value: unknown): value is SearchKind => value === 'files' || value === 'content'

const kinds: SearchKind[] = ['files', 'content']

/**
 * Registers the channels of the search. Returns the way to stop it for good, which kills every
 * ripgrep at once.
 */
export function registerSearchHandlers(
  { ipc, projects }: Pick<MainContext, 'ipc' | 'projects'>,
  dependencies: SearchDependencies,
): () => void {
  const limits = { ...searchLimits, ...dependencies.limits }
  /** The searches under way, one per project and kind. */
  const underWay = new Map<string, AbortController>()
  let disposed = false

  const keyOf = (projectId: string, kind: SearchKind): string => `${kind}\0${projectId}`

  function cancel(projectId: string, kind: SearchKind): void {
    const key = keyOf(projectId, kind)
    underWay.get(key)?.abort()
    underWay.delete(key)
  }

  /** Runs a search in place of the one of the same kind that is under way. */
  async function replace<Result>(
    projectId: string,
    kind: SearchKind,
    search: (context: SearchContext) => Promise<Result>,
  ): Promise<Result | { status: 'cancelled' }> {
    if (disposed) return { status: 'cancelled' }
    // Before anything is awaited, so that this also replaces what has not started yet.
    cancel(projectId, kind)
    const controller = new AbortController()
    const key = keyOf(projectId, kind)
    underWay.set(key, controller)
    const { signal } = controller
    try {
      const project = projects.list().find((each) => each.id === projectId)
      if (!project) throw new Error(`Project is not open: ${projectId}`)
      const root = await projects.resolvePath(projectId, project.root)
      const env = await dependencies.environment()
      if (signal.aborted) return { status: 'cancelled' }
      return await search({ root, env, limits, signal })
    } catch (error) {
      if (signal.aborted) return { status: 'cancelled' }
      throw error
    } finally {
      if (underWay.get(key) === controller) underWay.delete(key)
    }
  }

  projects.onDidClose(({ id }) => {
    for (const kind of kinds) cancel(id, kind)
  })

  ipc.handle(searchChannels.listFiles, [isString], (projectId) =>
    replace<FileListResult>(projectId, 'files', listProjectFiles),
  )
  ipc.handle(searchChannels.searchContent, [isString, isQuery], (projectId, query) =>
    replace<ContentResult>(projectId, 'content', (context) =>
      searchProjectContent(context, query),
    ),
  )
  ipc.handle(searchChannels.cancel, [isString, isKind], cancel)

  return () => {
    disposed = true
    for (const controller of underWay.values()) controller.abort()
    underWay.clear()
  }
}
