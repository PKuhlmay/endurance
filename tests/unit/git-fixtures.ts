// What the unit tests of the git domain share: real repositories in a temporary folder, with
// nothing of the user's Git configuration.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { vi } from 'vitest'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry } from '../../src/main/projects/registry'
import type { DiscardQuestion } from '../../src/main/git/discard'
import type { GitQuestion } from '../../src/main/git/questions'
import { registerGitHandlers, type GitDependencies } from '../../src/main/git/service'
import {
  gitChannels,
  type DiscardResult,
  type GitStatus,
  type GitStatusUnchanged,
} from '../../src/shared/git'
import type { Project } from '../../src/shared/projects'

export interface Sandbox {
  /** A folder of its own, removed by `dispose`. */
  base: string
  /** An environment without the user's Git configuration. */
  env: Record<string, string>
  /** Runs git in `folder` and returns what it printed, without the last line break. */
  git(folder: string, ...args: string[]): string
  /** An empty folder below `base`. */
  folder(...parts: string[]): string
  /** Writes a file, with its folders. */
  write(path: string, content: string): string
  /** A new repository with one commit of these files, or without a commit if there are none. */
  repository(name: string, files?: Record<string, string>): string
  dispose(): void
}

export function createSandbox(): Sandbox {
  // `.native` also expands the 8.3 short names of a Windows temp folder (C:\Users\RUNNER~1), which
  // git prints in their long form.
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-git-')))
  const home = join(base, 'home')
  mkdirSync(home)
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    // Homebrew's git is translated, and picks the system language even without LANG.
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  const git = (folder: string, ...args: string[]): string =>
    execFileSync('git', ['-C', folder, ...args], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\n$/, '')
  const folder = (...parts: string[]): string => {
    const path = join(base, ...parts)
    mkdirSync(path, { recursive: true })
    return path
  }
  const write = (path: string, content: string): string => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
    return path
  }
  const repository = (name: string, files: Record<string, string> = {}): string => {
    const root = folder(name)
    git(root, 'init', '--quiet', '--initial-branch=main')
    for (const [path, content] of Object.entries(files)) write(join(root, path), content)
    if (Object.keys(files).length > 0) {
      git(root, 'add', '--all')
      git(root, 'commit', '--quiet', '--message=init')
    }
    return root
  }
  return {
    base,
    env,
    git,
    folder,
    write,
    repository,
    dispose: () => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  }
}

type Handler = (...args: unknown[]) => unknown

/** The git domain as the app registers it, with a stand-in for the user and the Trash. */
export function createGitApp(sandbox: Sandbox, overrides: Partial<GitDependencies> = {}) {
  const handlers = new Map<string, { guards: Guard<unknown>[]; handler: Handler }>()
  const ipc: IpcRegistrar = {
    handle: (channel, guards, handler) => {
      handlers.set(channel, {
        guards: guards as Guard<unknown>[],
        handler: handler as unknown as Handler,
      })
    },
    on: () => {},
  }
  const projects = createProjectRegistry()
  const send = vi.fn<(channel: string, payload: unknown) => void>()
  const trash = sandbox.folder('trash')
  /** What went into the stand-in for the Trash: the path it had. */
  const trashed: string[] = []
  /** What was shown in the Finder. */
  const shown: string[] = []
  const asked: DiscardQuestion[] = []
  /** What was asked besides the discard of one file (IDE-193). */
  const questions: GitQuestion[] = []
  /** What was put on the clipboard. */
  const clipboard: string[] = []
  const answers = { confirm: true, ask: true }
  const { git, dispose } = registerGitHandlers(
    { ipc, projects, send, window: () => null },
    {
      environment: async () => sandbox.env,
      confirm: async (question) => {
        asked.push(question)
        return answers.confirm
      },
      writeClipboard: (text) => void clipboard.push(text),
      ask: async (question) => {
        questions.push(question)
        return answers.ask
      },
      trashItem: async (path) => {
        const { renameSync } = await import('node:fs')
        renameSync(path, join(trash, `${trashed.length}`))
        trashed.push(path)
      },
      showInFinder: (path) => void shown.push(path),
      watchTree: () => ({ close: () => {} }),
      ...overrides,
    },
  )

  async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    const entry = handlers.get(channel)
    if (!entry) throw new Error(`No handler: ${channel}`)
    const valid =
      args.length === entry.guards.length && entry.guards.every((guard, i) => guard(args[i]))
    if (!valid) throw new Error(`Invalid arguments: ${channel}`)
    return entry.handler(...args)
  }

  return {
    git,
    dispose,
    projects,
    send,
    handlers,
    asked,
    questions,
    clipboard,
    answers,
    trashed,
    shown,
    /** The content of the n-th entry of the stand-in for the Trash. */
    trashFile: (index: number): string => join(trash, `${index}`),
    /** Opens the folder as a project that the user trusts; `projects.open` alone is not trusted. */
    open: async (folder: string): Promise<Project> => {
      const opened = await projects.open(folder)
      projects.trust(opened.root)
      return opened
    },
    status: (project: Project) => invoke(gitChannels.status, project.id, null) as Promise<GitStatus>,
    /** The status as the UI asks for it, with the version it holds. */
    statusSince: (project: Project, known: string | null) =>
      invoke(gitChannels.status, project.id, known) as Promise<GitStatus | GitStatusUnchanged>,
    discard: (project: Project, path: string) =>
      invoke(gitChannels.discard, project.id, path) as Promise<DiscardResult>,
    invoke,
  }
}

export type GitApp = ReturnType<typeof createGitApp>
