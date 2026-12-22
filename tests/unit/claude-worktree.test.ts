// Claude sessions in copies of their own. Git is the real one, in temporary repositories and
// without the user's configuration. The registry, the state and the Claude handlers are the
// real ones; the terminals, the question and the Trash are fakes, and no claude runs.
import type { MessageBoxOptions } from 'electron'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerClaudeHandlers } from '../../src/main/claude/service'
import type { UserEnvironment } from '../../src/main/environment'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry } from '../../src/main/projects/registry'
import { openStateFile } from '../../src/main/state/file'
import { createSessionStore } from '../../src/main/state/session'
import type { TerminalRequest } from '../../src/main/terminal/host'
import type { Program } from '../../src/main/terminal/programs'
import type { PtyExit, PtySession } from '../../src/main/terminal/pty-service'
import {
  claudeChannels,
  copyNameLimit,
  copyNameProblem,
  type CopyNotice,
  type CreatedCopySession,
  type KeptClaudeSessions,
  type OpenedCopy,
  type ProjectCopies,
  type RemovedCopy,
  type ResumeProblem,
} from '../../src/shared/claude'
import { resolve as german, type LocalizedText } from '../../src/shared/i18n'
import type { Project } from '../../src/shared/projects'
import { pathOf, writeFakeClaude } from './fake-claude'
import { onWindows } from './mac-only'

/** What a text of the main process says in German, as the UI writes it. */
const said = (text: LocalizedText | null): string => (text === null ? '' : german('de', text))

/**
 * An answer of the main process with its texts written out in German, so that the tests state
 * the sentences that the user reads.
 */
type Said<T> = T extends { status: 'failed' | 'refused'; message: LocalizedText }
  ? { status: T['status']; message: string }
  : T extends { status: 'removed'; notice: LocalizedText | null; branch: infer B }
    ? { status: 'removed'; notice: string | null; branch: B }
    : T

function sayAll<T extends object>(answer: T): Said<T> {
  const copy: Record<string, unknown> = { ...(answer as Record<string, unknown>) }
  if ('message' in copy) copy.message = said(copy.message as LocalizedText)
  if (copy.notice !== undefined && copy.notice !== null) copy.notice = said(copy.notice as LocalizedText)
  return copy as Said<T>
}

const size = { cols: 80, rows: 24 }
const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

let box: string

beforeEach(() => {
  // `.native` also expands the short names of Windows (RUNNER~1), as Git and the registry do.
  box = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-copy-')))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  // A test may have taken the right to write away. Windows has no such permission to give back.
  if (!onWindows) execFileSync('/bin/chmod', ['-R', 'u+w', box])
  rmSync(box, { recursive: true, force: true })
})

function folder(...parts: string[]): string {
  const path = join(box, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

/** Nothing of the user's Git: no configuration, no repository, no questions. */
function gitEnv(): Record<string, string> {
  return {
    PATH: pathOf(join(box, 'bin'), process.env.PATH ?? ''),
    HOME: folder('home'),
    // Homebrew's git is translated, and picks the system language even without LANG.
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: 'pipe' }).trim()

function commit(cwd: string, name: string, content = name): void {
  writeFileSync(join(cwd, name), `${content}\n`)
  git(cwd, 'add', '--', name)
  git(cwd, 'commit', '--quiet', '-m', name)
}

/** A repository with one commit, which ignores `.env` and `node_modules/`. */
function repository(...parts: string[]): string {
  const root = folder(...(parts.length > 0 ? parts : ['dev', 'weather']))
  git(root, 'init', '--quiet', '--initial-branch=main')
  commit(root, '.gitignore', '.env\nnode_modules/')
  commit(root, 'readme.md')
  return root
}

const branches = (root: string): string[] =>
  git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n')

/** The folders of the worktrees that Git has, the repository's own first. */
const worktrees = (root: string): string[] =>
  git(root, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    // Git prints C:/Users/..., the paths of the tests have backslashes on Windows.
    .map((line) => normalize(line.slice('worktree '.length)))

const copyFolder = (root: string, name: string): string => join(`${root}-kopien`, name)

// --- One run of the main process ------------------------------------------------------------

type Registered = Map<string, { guards: Guard<unknown>[]; run: (...args: never[]) => unknown }>

interface Started {
  request: TerminalRequest
  program: Program
  exit(code: number): void
}

async function run() {
  const registry = createProjectRegistry()
  const stateFile = join(folder('data'), 'state.json')
  const session = createSessionStore(openStateFile(stateFile), registry)
  const calls: Registered = new Map()
  const notices: Said<CopyNotice>[] = []
  const started: Started[] = []
  const bin = folder('bin')
  writeFakeClaude(bin)
  const user: UserEnvironment = {
    env: gitEnv(),
    shell: '/bin/zsh',
    source: 'login-shell',
    failure: null,
  }
  const trashed = folder('trash')
  /** Everything that was asked about a copy; `answer` says what the user does. */
  const asked: MessageBoxOptions[] = []
  const answer = {
    remove: false,
    /** What happens while the question is open. */
    meanwhile: (): void | Promise<void> => {},
  }
  const trash = vi.fn(async (path: string) => {
    renameSync(path, join(trashed, `${readdirSync(trashed).length}`))
  })
  /** What closing a terminal does: whether the user agrees, and when claude has ended. */
  const closing = { agrees: true, endsAtOnce: true }

  registerClaudeHandlers(
    {
      ipc: {
        handle: (channel: string, guards: unknown, handler: unknown) =>
          calls.set(channel, { guards, run: handler } as never),
        on: () => {},
      } as unknown as IpcRegistrar,
      send: (channel, payload) => {
        if (channel === claudeChannels.copyNotice) {
          const notice = payload as CopyNotice
          notices.push({ projectId: notice.projectId, message: said(notice.message) })
        }
      },
      projects: registry,
    },
    {
      keep: (source) => session.keepClaudeSessions(source),
      environment: async () => user,
      refreshEnvironment: async () => user,
      hooks: {
        open: async () => ({ settingsFile: '/hooks/settings.json', release: () => {} }),
        dispose: () => {},
      },
      removal: {
        async confirm(question) {
          asked.push(question)
          await answer.meanwhile()
          return answer.remove
        },
        trash,
      },
      terminals: {
        async start(request, describeProgram) {
          const program = await describeProgram(user)
          let ended: PtyExit | null = null
          const listeners: ((exit: PtyExit) => void)[] = []
          started.push({
            request,
            program,
            exit(exitCode) {
              ended = { exitCode, signal: null }
              for (const listener of listeners.splice(0)) listener(ended)
            },
          })
          return {
            onExit(listener: (exit: PtyExit) => void) {
              if (ended) listener(ended)
              else listeners.push(listener)
              return () => {}
            },
          } as unknown as PtySession
        },
        async close(id) {
          if (closing.agrees && closing.endsAtOnce) {
            started.find((each) => each.request.id === id)?.exit(0)
          }
          return closing.agrees
        },
      },
    },
  )

  async function invoke<Result>(channel: string, ...args: unknown[]): Promise<Result> {
    const found = calls.get(channel)
    const accepted =
      found !== undefined &&
      found.guards.length === args.length &&
      found.guards.every((guard, index) => guard(args[index]))
    expect(accepted, `${channel} accepts the arguments`).toBe(true)
    return (await found?.run(...(args as never[]))) as Result
  }

  const loaded = await session.load()
  let terminals = 0
  const terminalId = (): string => `00000000-0000-4000-8000-${String(++terminals).padStart(12, '0')}`

  const app = {
    registry,
    session,
    calls,
    invoke,
    notices,
    started,
    asked,
    answer,
    trash,
    trashed,
    closing,
    loaded,
    stateFile,
    open: (root: string): Promise<Project> => registry.open(root),
    list: (project: Project) => invoke<KeptClaudeSessions>(claudeChannels.list, project.id),
    copies: (project: Project) => invoke<ProjectCopies>(claudeChannels.copies, project.id),
    createInCopy: async (project: Project, name: string) =>
      sayAll(await invoke<CreatedCopySession>(claudeChannels.createInCopy, project.id, name)),
    /** A session in a new copy. */
    async copySession(project: Project, name: string): Promise<string> {
      const result = await app.createInCopy(project, name)
      expect(result).toMatchObject({ status: 'created' })
      return result.status === 'created' ? result.session.id : ''
    },
    async plainSession(project: Project): Promise<string> {
      const result = await invoke<CreatedCopySession>(claudeChannels.create, project.id)
      return result.status === 'created' ? result.session.id : ''
    },
    async startSession(id: string): Promise<Started> {
      await invoke(claudeChannels.start, id, terminalId(), size)
      const last = started.at(-1)
      if (!last) throw new Error('nothing started')
      return last
    },
    close: (id: string) => invoke<boolean>(claudeChannels.close, id),
    openCopy: async (id: string) => sayAll(await invoke<OpenedCopy>(claudeChannels.openCopy, id)),
    removeCopy: async (project: Project, name: string) =>
      sayAll(await invoke<RemovedCopy>(claudeChannels.removeCopy, project.id, name)),
    problem: (id: string) => invoke<ResumeProblem | null>(claudeChannels.problem, id),
  }
  return app
}

type App = Awaited<ReturnType<typeof run>>

const messageOf = (result: Said<CreatedCopySession> | Said<OpenedCopy>): string =>
  result.status === 'failed' ? result.message : `not failed: ${result.status}`

/** One repository, open, with a session in a new copy called "charts". */
async function withCopy() {
  const root = repository()
  const app = await run()
  const project = await app.open(root)
  const id = await app.copySession(project, 'charts')
  return { root, app, project, id, copy: copyFolder(root, 'charts') }
}

const detailOf = (app: App): string => app.asked.at(-1)?.detail ?? ''

// --- Names --------------------------------------------------------------------------------

describe('the name of a copy', () => {
  it.each(['charts', 'IDE-30', 'a', 'fix_2', 'x'.repeat(copyNameLimit)])('may be %j', (name) => {
    expect(copyNameProblem(name)).toBeNull()
  })

  const unusable = [
    '',
    '-x',
    '--force',
    '_x',
    '.',
    '..',
    '../x',
    'a/b',
    'a\\b',
    'a b',
    ' a',
    'a\n',
    'a\0b',
    '.hidden',
    'x.lock',
    'x.',
    'a..b',
    'a@{1}',
    'a~1',
    'a^',
    'a:b',
    'a?',
    'a*',
    'a[',
    'Übersicht',
    'x'.repeat(copyNameLimit + 1),
  ]

  it.each(unusable)('must not be %j', (name) => {
    expect(copyNameProblem(name)).toEqual(
      expect.objectContaining({ key: expect.stringMatching(/^claude\.main\.name\./) }),
    )
  })

  it('is checked by the main process, which then makes nothing', async () => {
    const root = repository()
    const app = await run()
    const project = await app.open(root)

    for (const name of unusable) {
      const result = await app.createInCopy(project, name)
      expect(messageOf(result), JSON.stringify(name)).toBe(said(copyNameProblem(name)))
    }

    expect(existsSync(`${root}-kopien`)).toBe(false)
    expect(branches(root)).toEqual(['main'])
    expect(worktrees(root)).toEqual([root])
    expect(app.started).toEqual([])
  })

  it('is all that the page can send: never a folder or an argument of Git', async () => {
    const app = await run()
    const guards = app.calls.get(claudeChannels.createInCopy)?.guards ?? []

    expect(guards).toHaveLength(2)
    expect(guards[1]?.('charts')).toBe(true)
    expect(guards[1]?.({ name: 'charts', folder: '/' })).toBe(false)
    expect(guards[1]?.(['--force'])).toBe(false)
    expect(guards[1]?.('x'.repeat(1001))).toBe(false)
  })
})

// --- Creating -----------------------------------------------------------------------------

describe('a session in a copy of its own', () => {
  it('gets a worktree beside the project on a branch of its own', async () => {
    const { root, app, project, id, copy } = await withCopy()

    expect(copy).toBe(join(box, 'dev', 'weather-kopien', 'charts'))
    expect(worktrees(root)).toEqual([root, copy])
    expect(git(copy, 'symbolic-ref', '--short', 'HEAD')).toBe('claude/charts')
    expect(git(copy, 'rev-parse', 'HEAD')).toBe(git(root, 'rev-parse', 'main'))
    expect(readFileSync(join(copy, 'readme.md'), 'utf8')).toBe('readme.md\n')
    // The project folder stays as it was.
    expect(git(root, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(git(root, 'status', '--porcelain')).toBe('')
    expect((await app.list(project)).sessions).toEqual([{ id, title: 'Sitzung 1' }])
  })

  it('runs claude there', async () => {
    const { app, project, id, copy } = await withCopy()

    const { request, program } = await app.startSession(id)

    expect(program.cwd).toBe(copy)
    expect(request.projectId).toBe(project.id)
    await expect(app.problem(id)).resolves.toBeNull()
  })

  it('goes on there after a restart', async () => {
    const { root, app, project, id, copy } = await withCopy()
    await app.startSession(id)
    app.session.flush()

    const next = await run()
    await expect(next.list(project)).resolves.toEqual({
      sessions: [{ id, title: 'Sitzung 1' }],
      activeId: id,
    })
    const { program } = await next.startSession(id)

    expect(program.cwd).toBe(copy)
    expect(program.args.slice(0, 2)).toEqual(['--resume', id])
    await expect(next.copies(project)).resolves.toEqual({
      own: null,
      sessions: {
        [id]: { name: 'charts', folder: copy, branch: 'claude/charts', merge: { state: 'none' } },
      },
    })
    expect(worktrees(root)).toEqual([root, copy])
  })

  it('starts from the last commit, without what is not committed or ignored', async () => {
    const root = repository()
    writeFileSync(join(root, '.env'), 'secret')
    writeFileSync(join(root, 'readme.md'), 'changed\n')
    const app = await run()

    await app.copySession(await app.open(root), 'charts')

    const copy = copyFolder(root, 'charts')
    expect(existsSync(join(copy, '.env'))).toBe(false)
    expect(readFileSync(join(copy, 'readme.md'), 'utf8')).toBe('readme.md\n')
    expect(readFileSync(join(root, 'readme.md'), 'utf8')).toBe('changed\n')
  })

  it('runs no hook of the repository while the copy is made', async () => {
    const root = repository()
    const mark = join(box, 'hook-ran')
    writeFileSync(join(root, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\n: > '${mark}'\n`)
    chmodSync(join(root, '.git', 'hooks', 'post-checkout'), 0o755)
    const app = await run()

    await app.copySession(await app.open(root), 'charts')

    expect(existsSync(mark)).toBe(false)
  })

  async function refused(root: string, name = 'charts'): Promise<[App, string]> {
    const app = await run()
    const project = await app.open(root)
    const result = await app.createInCopy(project, name)
    expect(result.status).toBe('failed')
    await expect(app.list(project)).resolves.toMatchObject({ sessions: [] })
    return [app, messageOf(result)]
  }

  async function leavesAlone(kind: string): Promise<void> {
    const root = repository()
    const target = copyFolder(root, 'charts')
    mkdirSync(`${root}-kopien`)
    const elsewhere = folder('elsewhere')
    if (kind === 'file') writeFileSync(target, 'mine')
    else if (kind === 'link') symlinkSync(elsewhere, target)
    else mkdirSync(target)
    if (kind === 'folder') writeFileSync(join(target, 'notes.txt'), 'mine')

    const [, message] = await refused(root)

    expect(message).toContain(target)
    expect(existsSync(target)).toBe(true)
    if (kind === 'folder') expect(readFileSync(join(target, 'notes.txt'), 'utf8')).toBe('mine')
    if (kind === 'file') expect(readFileSync(target, 'utf8')).toBe('mine')
    if (kind === 'empty folder') expect(readdirSync(target)).toEqual([])
    expect(readdirSync(elsewhere)).toEqual([])
    expect(branches(root)).toEqual(['main'])
    expect(worktrees(root)).toEqual([root])
  }

  it.each(['folder', 'empty folder', 'file'])('leaves a %s that is in its place alone', (kind) =>
    leavesAlone(kind),
  )

  it.skipIf(onWindows)(
    'leaves a link that is in its place alone (not on Windows: a symbolic link needs a privilege)',
    () => leavesAlone('link'),
  )

  it.each(['claude/charts', 'claude/Charts', 'claude', 'claude/charts/old'])(
    'does not take over the branch %j that is there already',
    async (branch) => {
      const root = repository()
      git(root, 'branch', branch)
      const before = git(root, 'rev-parse', branch)
      commit(root, 'later.txt')

      const [, message] = await refused(root)

      expect(message).toContain(branch)
      expect(git(root, 'rev-parse', branch)).toBe(before)
      expect(branches(root).sort()).toEqual([branch, 'main'].sort())
      expect(existsSync(`${root}-kopien`)).toBe(false)
    },
  )

  it('leaves a worktree alone that Git still has there without its folder', async () => {
    const root = repository()
    const target = copyFolder(root, 'charts')
    git(root, 'worktree', 'add', '--quiet', '-b', 'other', target)
    renameSync(target, join(box, 'moved-away'))

    const [, message] = await refused(root)

    expect(message).toContain(target)
    expect(worktrees(root)).toEqual([root, target])
    expect(branches(root).sort()).toEqual(['main', 'other'])
    expect(existsSync(`${root}-kopien`) ? readdirSync(`${root}-kopien`) : []).toEqual([])
  })

  it.skipIf(onWindows)('does not go through a link where the copies belong (not on Windows: a symbolic link needs a privilege)', async () => {
    const root = repository()
    const elsewhere = folder('elsewhere')
    symlinkSync(elsewhere, `${root}-kopien`)

    const [, message] = await refused(root)

    expect(message).toContain(`${root}-kopien`)
    expect(readdirSync(elsewhere)).toEqual([])
    expect(branches(root)).toEqual(['main'])
  })

  it('needs a Git repository', async () => {
    const root = folder('dev', 'plain')

    const [, message] = await refused(root)

    expect(message).toContain('kein Git-Repository')
    expect(existsSync(`${root}-kopien`)).toBe(false)
  })

  it('needs a commit to start from', async () => {
    const root = folder('dev', 'fresh')
    git(root, 'init', '--quiet')

    const [, message] = await refused(root)

    expect(message).toContain('noch keinen Commit')
    expect(existsSync(`${root}-kopien`)).toBe(false)
  })

  it('needs the top folder of the repository as the project', async () => {
    const top = repository()
    const root = folder('dev', 'weather', 'app')

    const [, message] = await refused(root)

    expect(message).toContain('Unterordner')
    expect(message).toContain(top)
    expect(existsSync(`${root}-kopien`)).toBe(false)
    expect(branches(top)).toEqual(['main'])
  })

  it('is not made from a folder that is a worktree itself', async () => {
    const main = repository()
    const root = join(box, 'dev', 'side')
    git(main, 'worktree', 'add', '--quiet', '-b', 'side', root)

    const [, message] = await refused(root)

    expect(message).toContain('selbst schon eine Kopie')
    expect(message).toContain(main)
    expect(existsSync(`${root}-kopien`)).toBe(false)
  })

  it('says if there is no git', async () => {
    const root = repository()
    // The PATH of this user holds the fake claude alone.
    const without = await runWithPath(join(box, 'bin'))

    const result = await without.createInCopy(await without.open(root), 'charts')

    expect(messageOf(result)).toContain('git wurde nicht gefunden')
    expect(existsSync(`${root}-kopien`)).toBe(false)
  })

  it.skipIf(onWindows)('says if the folder beside the project cannot be written to (not on Windows: no permission bits to take away)', async () => {
    const root = repository()
    chmodSync(join(box, 'dev'), 0o555)

    const [, message] = await refused(root)

    expect(message).toContain('Schreibrechte')
    expect(branches(root)).toEqual(['main'])
    expect(worktrees(root)).toEqual([root])
  })

  /** A file that Git has to run through a program of the repository's settings to check out. */
  function filtered(root: string, smudge: string): void {
    commit(root, '.gitattributes', '*.big filter=slow')
    commit(root, 'data.big')
    git(root, 'config', 'filter.slow.clean', 'cat')
    git(root, 'config', 'filter.slow.smudge', smudge)
    git(root, 'config', 'filter.slow.required', 'true')
  }

  it('leaves nothing behind if Git fails halfway', async () => {
    const root = repository()
    filtered(root, 'false')

    const [, message] = await refused(root)

    expect(message).toContain('Die Kopie konnte nicht angelegt werden')
    expect(existsSync(`${root}-kopien`)).toBe(false)
    expect(branches(root)).toEqual(['main'])
    expect(worktrees(root)).toEqual([root])
  })

  it('keeps the folder of the copies, and the other copies, if Git fails', async () => {
    const root = repository()
    const app = await run()
    const project = await app.open(root)
    await app.copySession(project, 'first')
    filtered(root, 'false')

    const result = await app.createInCopy(project, 'second')

    expect(result.status).toBe('failed')
    expect(readdirSync(`${root}-kopien`)).toEqual(['first'])
    expect(branches(root).sort()).toEqual(['claude/first', 'main'])
  })

  it('is taken back if the project closes while the copy is made', async () => {
    const root = repository()
    const flag = join(box, 'checking-out')
    // Git runs the filter by `sh`, which wants no backslashes (Windows).
    filtered(root, `sh -c ': > "${flag.replaceAll('\\', '/')}"; sleep 0.5; cat'`)
    const app = await run()
    const project = await app.open(root)

    const result = app.createInCopy(project, 'charts').then(
      () => 'resolved',
      () => 'rejected',
    )
    await expect.poll(() => existsSync(flag), { timeout: 5000 }).toBe(true)
    app.registry.close(project.id)

    await expect(result).resolves.toBe('rejected')
    expect(existsSync(`${root}-kopien`)).toBe(false)
    expect(branches(root)).toEqual(['main'])
    expect(worktrees(root)).toEqual([root])
  })

  it('makes one copy of two that are asked for under one name', async () => {
    const root = repository()
    const app = await run()
    const project = await app.open(root)

    const results = await Promise.all([
      app.createInCopy(project, 'charts'),
      app.createInCopy(project, 'charts'),
    ])

    expect(results.map((each) => each.status).sort()).toEqual(['created', 'failed'])
    expect(worktrees(root)).toEqual([root, copyFolder(root, 'charts')])
    expect(branches(root).sort()).toEqual(['claude/charts', 'main'])
  })
})

/** A run whose user has only this folder in the PATH. */
async function runWithPath(path: string): Promise<App> {
  const keep = process.env.PATH
  process.env.PATH = path
  try {
    return await run()
  } finally {
    process.env.PATH = keep
  }
}

/** A run that restores a project with one session in the folder that the state file names. */
async function restoredIn(root: string, sessionFolder: string) {
  const id = '11111111-1111-4111-8111-111111111111'
  writeFileSync(
    join(folder('data'), 'state.json'),
    JSON.stringify({
      version: 1,
      projects: [
        {
          root,
          files: [],
          activeFile: null,
          claude: {
            sessions: [{ id, claudeSessionId: id, title: 'Alt', folder: sessionFolder }],
            activeSession: id,
          },
        },
      ],
    }),
  )
  const app = await run()
  const project = app.registry.list()[0] as Project
  return { app, project, id }
}

// --- Where the work happens ---------------------------------------------------------------

describe('which copy a window is in', () => {
  it('names the copies of the sessions, with the branch that is checked out now', async () => {
    const { app, project, id, copy } = await withCopy()
    const plain = await app.plainSession(project)

    const before = await app.copies(project)
    git(copy, 'switch', '--quiet', '-c', 'feature/other')
    const switched = await app.copies(project)
    git(copy, 'switch', '--quiet', '--detach')
    const detached = await app.copies(project)

    expect(before).toEqual({
      own: null,
      sessions: {
        [id]: { name: 'charts', folder: copy, branch: 'claude/charts', merge: { state: 'none' } },
      },
    })
    expect(switched.sessions[id]?.branch).toBe('feature/other')
    expect(detached.sessions[id]?.branch).toBeNull()
    expect(Object.keys(detached.sessions)).not.toContain(plain)
  })

  it('says whether the branch of a copy can be merged back, and into which branch (IDE-194)', async () => {
    const { root, app, project, id, copy } = await withCopy()
    const merge = async () => (await app.copies(project)).sessions[id]?.merge

    // No commit of its own: nothing to merge.
    expect(await merge()).toEqual({ state: 'none' })

    commit(copy, 'new.txt')
    expect(await merge()).toEqual({ state: 'ready', branch: 'claude/charts', target: 'main' })

    // The project is on another branch than the one the copy was made from.
    git(root, 'switch', '--quiet', '-c', 'feature/other')
    expect(await merge()).toEqual({ state: 'elsewhere', branch: 'claude/charts', target: 'main' })

    git(root, 'switch', '--quiet', 'main')
    git(root, 'merge', '--quiet', '--ff-only', 'claude/charts')
    expect(await merge()).toEqual({ state: 'none' })
  })

  it('offers no merge for a copy that was made on no branch', async () => {
    const root = repository()
    git(root, 'switch', '--quiet', '--detach')
    const app = await run()
    const project = await app.open(root)
    const id = await app.copySession(project, 'charts')
    commit(copyFolder(root, 'charts'), 'new.txt')

    expect((await app.copies(project)).sessions[id]?.merge).toEqual({ state: 'none' })
  })

  it('opens the copy of a session as a project of its own', async () => {
    const { app, id, copy } = await withCopy()

    const result = await app.openCopy(id)

    expect(result).toMatchObject({ status: 'opened', project: { root: copy, name: 'charts' } })
    expect(app.registry.list().map((each) => each.root)).toContain(copy)
    if (result.status !== 'opened') return
    await expect(app.copies(result.project)).resolves.toEqual({
      own: { name: 'charts', folder: copy, branch: 'claude/charts', source: 'weather' },
      sessions: {},
    })
  })

  it('brings the tab of a copy back after a restart', async () => {
    const { root, app, id, copy } = await withCopy()
    await app.openCopy(id)
    app.session.flush()

    const next = await run()

    expect(next.registry.list().map((each) => each.root)).toEqual([root, copy])
    const tab = next.registry.list()[1] as Project
    await expect(next.copies(tab)).resolves.toMatchObject({ own: { name: 'charts' } })
  })

  /** A plain folder where a copy of this name would be. */
  function placeOfCopy(root: string, name: string): string {
    const path = copyFolder(root, name)
    mkdirSync(path, { recursive: true })
    return path
  }

  /** Writes what Endurance writes about a copy into what Git keeps of a worktree. */
  function forge(worktree: string, note: object): void {
    const adminDir = git(worktree, 'rev-parse', '--path-format=absolute', '--git-dir')
    writeFileSync(join(adminDir, 'endurance-copy.json'), JSON.stringify(note))
  }

  type Setup = (root: string) => string

  /** Folders that a state file could name, none of them a copy that Endurance made. */
  const strangers: [string, Setup][] = [
    ['any folder', () => folder('secret')],
    ['a folder in the place of a copy', (root) => placeOfCopy(root, 'mine')],
    [
      'a worktree that the user made in the place of a copy',
      (root) => {
        const target = copyFolder(root, 'mine')
        git(root, 'worktree', 'add', '--quiet', '-b', 'claude/mine', target)
        return target
      },
    ],
    [
      'a worktree elsewhere with a note of its own',
      (root) => {
        const target = join(box, 'documents')
        git(root, 'worktree', 'add', '--quiet', '-b', 'claude/documents', target)
        forge(target, { folder: target, repository: root, name: 'documents' })
        return target
      },
    ],
    [
      'a folder that only points to what Git keeps of a copy',
      (root) => {
        const real = copyFolder(root, 'real')
        git(root, 'worktree', 'add', '--quiet', '-b', 'claude/real', real)
        const target = placeOfCopy(root, 'fake')
        // Even with a note that names the other folder.
        forge(real, { folder: target, repository: root, name: 'fake' })
        writeFileSync(join(target, '.git'), readFileSync(join(real, '.git')))
        return target
      },
    ],
  ]

  it.each(strangers)('never opens or names %s', async (_label, setup) => {
    const root = repository()
    const stranger = setup(root)
    const { app, project, id } = await restoredIn(root, stranger)

    const result = await app.openCopy(id)

    expect(result.status).toBe('failed')
    expect(app.registry.list().map((each) => each.root)).toEqual([root])
    await expect(app.registry.openAllowed(stranger)).rejects.toThrow('not allowed')
    await expect(app.copies(project)).resolves.toEqual({ own: null, sessions: {} })
  })

  it('never opens the copy of another project', async () => {
    const { root, copy, app } = await withCopy()
    app.session.flush()
    const other = repository('dev', 'cash')
    const next = await restoredIn(other, copy)

    const result = await next.app.openCopy(next.id)

    expect(result.status).toBe('failed')
    expect(next.app.registry.list().map((each) => each.root)).toEqual([other])
    expect(worktrees(root)).toContain(copy)
  })

  it('says if the copy is gone, and starts nothing there', async () => {
    const { app, id, copy } = await withCopy()
    rmSync(copy, { recursive: true })

    const result = await app.openCopy(id)

    expect(messageOf(result)).toContain(copy)
    await expect(app.invoke(claudeChannels.start, id, '00000000-0000-4000-8000-000000000009', size))
      .rejects.toThrow()
    await expect(app.problem(id)).resolves.toEqual({ kind: 'folder-gone', folder: copy })
    expect(app.started).toEqual([])
  })
})

// --- Removing -----------------------------------------------------------------------------

describe('closing the session of a copy', () => {
  /** Everything of the copy is still there. */
  function expectKept(root: string, copy: string, branch = 'claude/charts'): void {
    expect(existsSync(join(copy, 'readme.md'))).toBe(true)
    expect(worktrees(root)).toContain(copy)
    expect(branches(root)).toContain(branch)
  }

  const notice = (app: App): string => app.notices.map((each) => each.message).join(' | ')

  it('asks, with keeping as the default, and keeps all on that', async () => {
    const { root, app, id, copy } = await withCopy()

    await expect(app.close(id)).resolves.toBe(true)

    expect(app.asked).toHaveLength(1)
    expect(app.asked[0]).toMatchObject({
      message: 'Kopie „charts“ auch entfernen?',
      buttons: ['Kopie behalten', 'Kopie entfernen'],
      defaultId: 0,
      cancelId: 0,
    })
    expect(detailOf(app)).toContain(copy)
    expect(detailOf(app)).toContain('nichts, was in keinem Commit steht')
    expect(app.trash).not.toHaveBeenCalled()
    expect(app.notices).toEqual([])
    expectKept(root, copy)
  })

  it('moves the copy to the Trash and drops its merged branch when told to', async () => {
    const { root, app, id, copy } = await withCopy()
    app.answer.remove = true

    await app.close(id)

    expect(detailOf(app)).toContain('Der Zweig claude/charts wird gelöscht')
    expect(app.trash).toHaveBeenCalledExactlyOnceWith(copy)
    expect(existsSync(copy)).toBe(false)
    expect(readdirSync(app.trashed)).toHaveLength(1)
    expect(worktrees(root)).toEqual([root])
    expect(branches(root)).toEqual(['main'])
    expect(app.notices).toEqual([])
  })

  it('keeps a branch with commits that are not merged', async () => {
    const { root, app, id, copy } = await withCopy()
    commit(copy, 'new.txt')
    const tip = git(copy, 'rev-parse', 'HEAD')
    app.answer.remove = true

    await app.close(id)

    expect(detailOf(app)).toContain('Der Zweig claude/charts bleibt')
    expect(existsSync(copy)).toBe(false)
    expect(worktrees(root)).toEqual([root])
    expect(git(root, 'rev-parse', 'claude/charts')).toBe(tip)
  })

  it('drops a branch once its commits are in the branch of the project folder', async () => {
    const { root, app, id, copy } = await withCopy()
    commit(copy, 'new.txt')
    git(root, 'merge', '--quiet', '--ff-only', 'claude/charts')
    app.answer.remove = true

    await app.close(id)

    expect(branches(root)).toEqual(['main'])
  })

  it('keeps the branch while the project folder is on no branch', async () => {
    const { root, app, id } = await withCopy()
    git(root, 'switch', '--quiet', '--detach')
    app.answer.remove = true

    await app.close(id)

    expect(branches(root).filter((each) => !each.startsWith('('))).toContain('claude/charts')
  })

  it('names all that would be lost: changes, new files and ignored files', async () => {
    const { app, id, copy } = await withCopy()
    writeFileSync(join(copy, 'readme.md'), 'changed\n')
    writeFileSync(join(copy, 'draft.txt'), 'new')
    writeFileSync(join(copy, '.env'), 'secret')
    mkdirSync(join(copy, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(copy, 'node_modules', 'pkg', 'index.js'), '')

    await app.close(id)

    expect(detailOf(app)).toMatch(/Nicht committete Änderungen \(1\): readme\.md/)
    expect(detailOf(app)).toMatch(/Neue Dateien, die Git noch nicht kennt \(1\): draft\.txt/)
    expect(detailOf(app)).toMatch(/Von Git ignoriert[^:]*\(2\): [^\n]*\.env/)
    expect(detailOf(app)).toContain('node_modules/')
    expect(app.asked[0]?.buttons).toEqual(['Kopie behalten', 'Mit diesen Dateien entfernen'])
    expect(readFileSync(join(copy, '.env'), 'utf8')).toBe('secret')
  })

  it('names an ignored file even if it is all there is', async () => {
    const { app, id, copy } = await withCopy()
    writeFileSync(join(copy, '.env'), 'secret')

    await app.close(id)

    expect(detailOf(app)).toContain('.env')
    expect(detailOf(app)).not.toContain('nichts, was in keinem Commit steht')
    expect(app.asked[0]?.buttons?.[1]).toBe('Mit diesen Dateien entfernen')
  })

  it('names new files, whatever the settings of the repository hide', async () => {
    const { root, app, id, copy } = await withCopy()
    git(root, 'config', 'status.showUntrackedFiles', 'no')
    writeFileSync(join(copy, 'draft.txt'), 'new')

    await app.close(id)

    expect(detailOf(app)).toContain('draft.txt')
  })

  it('names changes that Git was told not to look at', async () => {
    const { app, id, copy } = await withCopy()
    git(copy, 'update-index', '--assume-unchanged', 'readme.md')
    writeFileSync(join(copy, 'readme.md'), 'local\n')

    await app.close(id)

    expect(detailOf(app)).toMatch(/Von Git nicht beobachtet[^:]*\(1\): readme\.md/)
  })

  it('shortens a long list, and says how many there are', async () => {
    const { app, id, copy } = await withCopy()
    for (let number = 1; number <= 12; number++) {
      writeFileSync(join(copy, `draft-${String(number).padStart(2, '0')}.txt`), 'new')
    }

    await app.close(id)

    expect(detailOf(app)).toContain('(12): draft-01.txt')
    expect(detailOf(app)).toContain('und 7 weitere')
    expect(detailOf(app)).not.toContain('draft-12.txt')
  })

  it('removes a copy with such files only on that answer, and into the Trash', async () => {
    const { root, app, id, copy } = await withCopy()
    writeFileSync(join(copy, '.env'), 'secret')
    writeFileSync(join(copy, 'draft.txt'), 'new')
    app.answer.remove = true

    await app.close(id)

    expect(existsSync(copy)).toBe(false)
    expect(readFileSync(join(app.trashed, '0', '.env'), 'utf8')).toBe('secret')
    expect(readFileSync(join(app.trashed, '0', 'draft.txt'), 'utf8')).toBe('new')
    expect(worktrees(root)).toEqual([root])
  })

  it('keeps the copy if something changes while it asks', async () => {
    const { root, app, id, copy } = await withCopy()
    app.answer.remove = true
    app.answer.meanwhile = () => writeFileSync(join(copy, 'late.txt'), 'new')

    await app.close(id)

    expect(app.trash).not.toHaveBeenCalled()
    expect(notice(app)).toContain('hat sich geändert')
    expectKept(root, copy)
  })

  it('keeps the copy if it is opened as a project while it asks', async () => {
    const { root, app, id, copy } = await withCopy()
    app.answer.remove = true
    app.answer.meanwhile = async () => void (await app.open(copy))

    await app.close(id)

    expect(app.trash).not.toHaveBeenCalled()
    expect(notice(app)).toContain('Projekt-Tab')
    expectKept(root, copy)
  })

  it('keeps the copy if the user has put another worktree there while it asks', async () => {
    const { root, app, id, copy } = await withCopy()
    app.answer.remove = true
    app.answer.meanwhile = () => {
      git(root, 'worktree', 'remove', copy)
      git(root, 'worktree', 'add', '--quiet', '-b', 'mine', copy)
    }

    await app.close(id)

    expect(app.trash).not.toHaveBeenCalled()
    expectKept(root, copy, 'mine')
  })

  it('asks only after claude has ended, which may still write', async () => {
    const { app, id, copy } = await withCopy()
    const running = await app.startSession(id)
    app.closing.endsAtOnce = false

    const closed = app.close(id)
    await settle(200)
    expect(app.asked).toEqual([])
    writeFileSync(join(copy, 'saved-last.txt'), 'new')
    running.exit(129)
    await closed

    expect(detailOf(app)).toContain('saved-last.txt')
  })

  it('asks nothing if the user keeps the session', async () => {
    const { root, app, id, copy, project } = await withCopy()
    await app.startSession(id)
    app.closing.agrees = false

    await expect(app.close(id)).resolves.toBe(false)

    expect(app.asked).toEqual([])
    await expect(app.list(project)).resolves.toMatchObject({ sessions: [{ id }] })
    expectKept(root, copy)
  })

  it('has forgotten the session when it asks, so that quitting then brings none back', async () => {
    const { root, app, id } = await withCopy()
    let saved = ''
    app.answer.meanwhile = () => {
      app.session.flush()
      saved = readFileSync(app.stateFile, 'utf8')
    }

    await app.close(id)

    // The state file is JSON, which writes a backslash of a Windows path twice.
    expect(saved).toContain(JSON.stringify(root).slice(1, -1))
    expect(saved).not.toContain(id)
  })

  it('neither asks nor removes while another session works in the copy', async () => {
    const { root, app, project, id, copy } = await withCopy()
    app.session.flush()
    // Two sessions of the project in one copy, as the state file can bring them back.
    const other = '22222222-2222-4222-8222-222222222222'
    const state = JSON.parse(readFileSync(app.stateFile, 'utf8')) as {
      projects: { claude: { sessions: object[] } }[]
    }
    state.projects[0]?.claude.sessions.push({
      id: other,
      claudeSessionId: other,
      title: 'Zweite',
      folder: copy,
    })
    writeFileSync(app.stateFile, JSON.stringify(state))
    const next = await run()
    next.answer.remove = true

    await next.close(id)

    expect(next.asked).toEqual([])
    expect(next.trash).not.toHaveBeenCalled()
    expect(next.notices).toEqual([
      { projectId: project.id, message: expect.stringContaining('„Zweite“') },
    ])
    expectKept(root, copy)

    // With the last one, it is asked.
    await next.close(other)

    expect(next.asked).toHaveLength(1)
    expect(existsSync(copy)).toBe(false)
  })

  it('neither asks nor removes while the copy is open as a project', async () => {
    const { root, app, project, id, copy } = await withCopy()
    await app.openCopy(id)
    app.answer.remove = true

    await app.close(id)

    expect(app.asked).toEqual([])
    expect(app.trash).not.toHaveBeenCalled()
    expect(app.notices).toEqual([
      { projectId: project.id, message: expect.stringContaining('als Projekt-Tab offen') },
    ])
    expectKept(root, copy)
  })

  it('also holds back while a folder inside of the copy is open', async () => {
    const root = repository()
    folder('dev', 'weather', 'app')
    commit(root, 'app/main.ts')
    const app = await run()
    const id = await app.copySession(await app.open(root), 'charts')
    await app.open(join(copyFolder(root, 'charts'), 'app'))
    app.answer.remove = true

    await app.close(id)

    expect(app.asked).toEqual([])
    expectKept(root, copyFolder(root, 'charts'))
  })

  it('asks nothing for a session in the project folder, or in the tab of a copy', async () => {
    const { root, app, project, id, copy } = await withCopy()
    const plain = await app.plainSession(project)
    const tab = await app.openCopy(id)
    if (tab.status !== 'opened') throw new Error('not opened')
    const inTab = await app.plainSession(tab.project)
    app.answer.remove = true

    await app.close(plain)
    await app.close(inTab)

    expect(app.asked).toEqual([])
    expect(app.notices).toEqual([])
    expectKept(root, copy)
  })

  it('never offers to remove the copy of another project', async () => {
    const { root, app, copy } = await withCopy()
    app.session.flush()
    const other = repository('dev', 'cash')
    const next = await restoredIn(other, copy)
    next.app.answer.remove = true

    await next.app.close(next.id)

    expect(next.app.asked).toEqual([])
    expect(next.app.trash).not.toHaveBeenCalled()
    expectKept(root, copy)
  })

  it('asks nothing and removes nothing when the project closes', async () => {
    const { root, app, project, copy } = await withCopy()
    app.answer.remove = true

    app.registry.close(project.id)
    await settle(200)

    expect(app.asked).toEqual([])
    expect(app.trash).not.toHaveBeenCalled()
    expectKept(root, copy)
  })

  it('never removes a worktree that the user put in the place of the copy', async () => {
    const { root, app, id, copy } = await withCopy()
    git(root, 'worktree', 'remove', copy)
    git(root, 'worktree', 'add', '--quiet', '-b', 'mine', copy)
    app.answer.remove = true

    await app.close(id)

    expect(app.asked).toEqual([])
    expect(app.trash).not.toHaveBeenCalled()
    expectKept(root, copy, 'mine')
  })

  it('never removes a copy that Git does not have any more', async () => {
    const { app, id, copy } = await withCopy()
    const adminDir = git(copy, 'rev-parse', '--path-format=absolute', '--git-dir')
    rmSync(adminDir, { recursive: true })
    app.answer.remove = true

    await app.close(id)

    expect(app.asked).toEqual([])
    expect(app.trash).not.toHaveBeenCalled()
    expect(existsSync(join(copy, 'readme.md'))).toBe(true)
  })

  /** What stands in the way of removing a copy, and a word of the reason that is given. */
  const obstacles: [string, (copy: string, root: string) => void, string][] = [
    ['locked', (copy, root) => void git(root, 'worktree', 'lock', copy), 'gesperrt'],
    [
      'on a commit that no branch has',
      (copy) => {
        git(copy, 'switch', '--quiet', '--detach')
        commit(copy, 'loose.txt')
      },
      'keinem Zweig',
    ],
    [
      'in the middle of a merge',
      (copy) => {
        commit(copy, 'both.txt', 'copy')
        git(copy, 'switch', '--quiet', '-c', 'side', 'HEAD~1')
        commit(copy, 'both.txt', 'side')
        expect(() => git(copy, 'merge', '--quiet', 'claude/charts')).toThrow()
      },
      'Git-Vorgang',
    ],
    [
      'in the middle of a rebase',
      (copy) => {
        commit(copy, 'step.txt')
        expect(() => git(copy, 'rebase', '--exec', 'false', 'HEAD~1')).toThrow()
      },
      'Git-Vorgang',
    ],
    [
      'the place of another worktree',
      (copy, root) =>
        void git(root, 'worktree', 'add', '--quiet', '-b', 'inner', join(copy, 'inner')),
      'weitere Kopie',
    ],
    [
      'holding submodules',
      (copy) => {
        const adminDir = git(copy, 'rev-parse', '--path-format=absolute', '--git-dir')
        mkdirSync(join(adminDir, 'modules', 'library'), { recursive: true })
      },
      'Submodule',
    ],
  ]

  it.each(obstacles)('does not offer to remove a copy that is %s', async (_label, make, reason) => {
    const { root, app, id, copy } = await withCopy()
    make(copy, root)
    app.answer.remove = true

    await app.close(id)

    expect(app.asked).toEqual([])
    expect(app.trash).not.toHaveBeenCalled()
    expect(notice(app)).toContain(reason)
    expect(notice(app)).toContain(copy)
    expect(existsSync(join(copy, 'readme.md'))).toBe(true)
    expect(worktrees(root)).toContain(copy)
    expect(branches(root)).toContain('claude/charts')
  })

  it('keeps all if the copy cannot be moved to the Trash', async () => {
    const { root, app, id, copy } = await withCopy()
    app.answer.remove = true
    app.trash.mockRejectedValue(new Error('no trash here'))

    await expect(app.close(id)).resolves.toBe(true)

    expect(notice(app)).toContain('nicht in den Papierkorb')
    expectKept(root, copy)
  })

  it('leaves a branch alone that is not the one Endurance made', async () => {
    const { root, app, id, copy } = await withCopy()
    git(copy, 'switch', '--quiet', '-c', 'feature/other')
    app.answer.remove = true

    await app.close(id)

    expect(branches(root).sort()).toEqual(['feature/other', 'main'])
  })

  it('keeps the other copies', async () => {
    const { root, app, project, id } = await withCopy()
    await app.copySession(project, 'second')
    // A worktree of the user whose folder is away for a while must stay known to Git.
    const away = join(box, 'away')
    git(root, 'worktree', 'add', '--quiet', '-b', 'away', away)
    renameSync(away, join(box, 'unmounted'))
    app.answer.remove = true

    await app.close(id)

    expect(worktrees(root).sort()).toEqual([root, away, copyFolder(root, 'second')].sort())
    expect(readdirSync(`${root}-kopien`)).toEqual(['second'])
  })
})

describe('removing a copy from the window of worktrees', () => {
  /** A copy that no session works in any more. */
  async function idleCopy() {
    const made = await withCopy()
    // The session closes, and the copy stays.
    await made.app.close(made.id)
    made.app.asked.length = 0
    return made
  }

  it('asks the question of a removal on request, without the "also" of the one that follows a session (IDE-194), and then moves the copy to the Trash', async () => {
    const { root, app, project, copy } = await idleCopy()
    app.answer.remove = true

    const result = await app.removeCopy(project, 'charts')

    expect(result).toEqual({
      status: 'removed',
      notice: null,
      branch: { name: 'claude/charts', deleted: true },
    })
    expect(app.asked).toHaveLength(1)
    expect(app.asked[0]).toMatchObject({
      message: 'Kopie „charts“ entfernen?',
      buttons: ['Kopie behalten', 'Kopie entfernen'],
      defaultId: 0,
      cancelId: 0,
    })
    expect(detailOf(app)).toContain('Der Zweig claude/charts wird gelöscht')
    expect(app.trash).toHaveBeenCalledExactlyOnceWith(copy)
    expect(existsSync(copy)).toBe(false)
    expect(worktrees(root)).toEqual([root])
    expect(branches(root)).toEqual(['main'])
  })

  it('keeps everything on "Kopie behalten"', async () => {
    const { root, app, project, copy } = await idleCopy()

    await expect(app.removeCopy(project, 'charts')).resolves.toEqual({ status: 'kept' })

    expect(app.trash).not.toHaveBeenCalled()
    expect(worktrees(root)).toContain(copy)
    expect(branches(root)).toContain('claude/charts')
  })

  it('keeps the branch if it has commits that are not merged', async () => {
    const { root, app, project, copy } = await idleCopy()
    commit(copy, 'new.txt')
    app.answer.remove = true

    const result = await app.removeCopy(project, 'charts')

    expect(result).toEqual({
      status: 'removed',
      notice: null,
      branch: { name: 'claude/charts', deleted: false },
    })
    expect(detailOf(app)).toContain('Der Zweig claude/charts bleibt')
    expect(branches(root).sort()).toEqual(['claude/charts', 'main'])
  })

  it('says that there was no branch to deal with when the copy had none any more (IDE-194)', async () => {
    const { root, app, project, copy } = await idleCopy()
    git(copy, 'switch', '--quiet', '-c', 'feature/other')
    git(root, 'branch', '--delete', 'claude/charts')
    app.answer.remove = true

    await expect(app.removeCopy(project, 'charts')).resolves.toEqual({
      status: 'removed',
      notice: null,
      branch: null,
    })
  })

  it('names what would be lost, as after a session', async () => {
    const { app, project, copy } = await idleCopy()
    writeFileSync(join(copy, 'scratch.txt'), 'x\n')
    writeFileSync(join(copy, '.env'), 'SECRET=1\n')

    await app.removeCopy(project, 'charts')

    expect(detailOf(app)).toContain('Neue Dateien, die Git noch nicht kennt (1): scratch.txt')
    expect(detailOf(app)).toContain('.env')
    expect(app.asked[0]?.buttons).toEqual(['Kopie behalten', 'Mit diesen Dateien entfernen'])
  })

  it('refuses while a session works in the copy, and asks nothing', async () => {
    const { root, app, project, copy } = await withCopy()
    app.answer.remove = true

    const result = await app.removeCopy(project, 'charts')

    expect(result).toEqual({
      status: 'refused',
      message: expect.stringContaining('arbeitet noch darin'),
    })
    expect(app.asked).toEqual([])
    expect(worktrees(root)).toContain(copy)
  })

  it('refuses while the copy is open as a project', async () => {
    const { app, project, copy } = await idleCopy()
    await app.open(copy)
    app.answer.remove = true

    const result = await app.removeCopy(project, 'charts')

    expect(result).toEqual({
      status: 'refused',
      message: expect.stringContaining('als Projekt-Tab offen'),
    })
    expect(app.asked).toEqual([])
    expect(app.trash).not.toHaveBeenCalled()
  })

  it('refuses a locked copy, and asks nothing', async () => {
    const { root, app, project, copy } = await idleCopy()
    git(root, 'worktree', 'lock', '--reason', 'on a stick', copy)
    app.answer.remove = true

    const result = await app.removeCopy(project, 'charts')

    expect(result.status).toBe('refused')
    expect(app.asked).toEqual([])
    expect(existsSync(copy)).toBe(true)
  })

  it('never removes a worktree that Endurance did not make, nor the main folder', async () => {
    const { root, app, project } = await idleCopy()
    const stranger = join(box, 'stranger')
    git(root, 'worktree', 'add', '--quiet', '-b', 'claude/stranger', stranger)
    app.answer.remove = true

    // Even one that lies exactly where a copy would, and the name of the project itself.
    const lookalike = copyFolder(root, 'stranger')
    git(root, 'worktree', 'add', '--quiet', '-b', 'claude/lookalike', lookalike)
    for (const name of ['stranger', 'lookalike', 'weather', 'nothing']) {
      const result = await app.removeCopy(project, name)
      expect(result, name).toEqual({
        status: 'refused',
        message: expect.stringContaining('keine Kopie'),
      })
    }
    expect(existsSync(lookalike)).toBe(true)

    expect(app.asked).toEqual([])
    expect(app.trash).not.toHaveBeenCalled()
    expect(existsSync(stranger)).toBe(true)
  })

  it('never removes the copy of another project', async () => {
    const { root, app, copy } = await idleCopy()
    const other = await app.open(repository('dev', 'cash'))
    app.answer.remove = true

    const result = await app.removeCopy(other, 'charts')

    expect(result.status).toBe('refused')
    expect(app.asked).toEqual([])
    expect(worktrees(root)).toContain(copy)
  })

  it('takes no name that could lead out of the folder of the copies', async () => {
    const { app, project, copy } = await idleCopy()
    app.answer.remove = true

    for (const name of ['../weather', '..', 'a/b', '', '-x']) {
      await expect(app.removeCopy(project, name), name).resolves.toMatchObject({
        status: 'refused',
      })
    }

    expect(app.asked).toEqual([])
    expect(existsSync(copy)).toBe(true)
  })

  it('works from a project that is a copy itself, for the others of its repository', async () => {
    const { root, app, project } = await idleCopy()
    await app.copySession(project, 'second')
    const inCopy = await app.open(copyFolder(root, 'charts'))
    app.answer.remove = true

    // "charts" is the project that is open; "second" has a session.
    const open = await app.removeCopy(inCopy, 'charts')
    expect(open.status).toBe('refused')
    const busy = await app.removeCopy(inCopy, 'second')
    expect(busy).toEqual({
      status: 'refused',
      message: expect.stringContaining('arbeitet noch darin'),
    })
  })

  it('takes only strings', async () => {
    const { app, project } = await idleCopy()
    await expect(app.invoke(claudeChannels.removeCopy, project.id)).rejects.toThrow()
    await expect(app.invoke(claudeChannels.removeCopy, project.id, 7)).rejects.toThrow()
  })
})
