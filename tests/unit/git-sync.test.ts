import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  classify,
  pushRemoteOf,
  quietFetchSetup,
  trustedSettingsPattern,
} from '../../src/main/git/sync'
import type { GitStatus } from '../../src/shared/git'
import { gitSyncChannels, type FetchOutcome, type SyncResult } from '../../src/shared/git-sync'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

vi.mock('electron', () => ({ dialog: {} }))

let sandbox: Sandbox
let app: GitApp
let root: string
let bare: string
let project: Project
const servers: Server[] = []

const base = {
  'a.txt': 'a: committed\n',
  'b.txt': 'b: committed\n',
  'sub/c.txt': 'c: committed\n',
}

const at = (path: string, folder = root): string => join(folder, path)
const git = (...args: string[]): string => sandbox.git(root, ...args)

/** A clone of the remote, where another person works. */
let other: string
const gitOther = (...args: string[]): string => sandbox.git(other, ...args)

beforeEach(async () => {
  sandbox = createSandbox()
  app = createGitApp(sandbox)
  root = sandbox.repository('r', base)
  git('config', 'pull.rebase', 'true')
  bare = sandbox.folder('origin.git')
  sandbox.git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
  git('remote', 'add', 'origin', bare)
  git('push', '--quiet', '--set-upstream', 'origin', 'main')
  other = join(sandbox.base, 'other')
  sandbox.git(sandbox.base, 'clone', '--quiet', bare, other)
  project = await app.open(root)
})
afterEach(async () => {
  app.dispose()
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  )
  sandbox.dispose()
})

const push = (branch = 'main', createOnServer = false): Promise<SyncResult> =>
  app.invoke(gitSyncChannels.push, project.id, branch, createOnServer) as Promise<SyncResult>
const pull = (branch = 'main'): Promise<SyncResult> =>
  app.invoke(gitSyncChannels.pull, project.id, branch) as Promise<SyncResult>
const fetch = (): Promise<FetchOutcome> =>
  app.invoke(gitSyncChannels.fetch, project.id) as Promise<FetchOutcome>

async function upstreamOf(): Promise<{ ahead: number | null; behind: number | null }> {
  const status: GitStatus = await app.status(project)
  if (status.kind !== 'repository' || status.upstream === null) throw new Error('no upstream')
  return { ahead: status.upstream.ahead, behind: status.upstream.behind }
}

/** Another person commits to the remote. */
function remoteCommit(path: string, content: string, message = 'remote'): void {
  sandbox.write(at(path, other), content)
  gitOther('commit', '--quiet', '--all', '--message', message)
  gitOther('push', '--quiet', 'origin', 'main')
}

function localCommit(path: string, content: string, message = 'local'): void {
  sandbox.write(at(path), content)
  git('commit', '--quiet', '--all', '--message', message)
}

/** A hook of the repository at `folder`, which is the bare one for a hook of the server. */
const hook = (name: string, script: string, folder = root): void => {
  const path = at(folder === bare ? `hooks/${name}` : `.git/hooks/${name}`, folder)
  sandbox.write(path, `#!/bin/sh\n${script}\n`)
  chmodSync(path, 0o755)
}

const script = (name: string, body: string): string => {
  const path = sandbox.write(join(sandbox.base, name), `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

/** A server that answers every request with "log in", as a host that wants credentials. */
async function credentialWall(): Promise<string> {
  const server = createServer((_request, response) => {
    response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="test"' })
    response.end()
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/repo.git`
}

/** A port on which nothing listens: connecting fails at once, without any network. */
const closedPort = 'http://127.0.0.1:1/repo.git'

describe('push', () => {
  it('sends the commits of the branch and says so', async () => {
    localCommit('a.txt', 'a: pushed\n')
    expect(await upstreamOf()).toEqual({ ahead: 1, behind: 0 })

    const result = await push()

    expect(result).toMatchObject({ ok: true, changed: true })
    expect(sandbox.git(bare, 'rev-parse', 'main')).toBe(git('rev-parse', 'HEAD'))
    expect(await upstreamOf()).toEqual({ ahead: 0, behind: 0 })
  })

  it('has nothing to send when the server is up to date', async () => {
    expect(await push()).toMatchObject({ ok: true, changed: false })
  })

  it('is rejected when the server has commits that the branch lacks, and changes nothing', async () => {
    remoteCommit('b.txt', 'b: remote\n')
    localCommit('a.txt', 'a: local\n')
    const remote = sandbox.git(bare, 'rev-parse', 'main')
    const local = git('rev-parse', 'HEAD')

    const result = await push()

    expect(result).toMatchObject({ ok: false, reason: 'git', problem: 'rejected', activity: null })
    // git was asked in English, so that this could be told, and its words are kept as said.
    expect(result).toMatchObject({ detail: expect.stringContaining('rejected') })
    expect(sandbox.git(bare, 'rev-parse', 'main')).toBe(remote)
    expect(git('rev-parse', 'HEAD')).toBe(local)
    expect(git('status', '--porcelain')).toBe('')
  })

  it('is told apart although the user\'s git speaks German', async () => {
    sandbox.env.LC_ALL = 'de_DE.UTF-8'
    sandbox.env.LANGUAGE = 'de'
    git('switch', '--quiet', '--create', 'feature')

    // git's sentence about a missing counterpart is translated, unlike the lists of refs.
    expect(await push('feature')).toMatchObject({ ok: false, problem: 'no-upstream' })
  })

  it('says that the server refused, when a hook of the server does', async () => {
    hook('pre-receive', 'echo "no pushes today" >&2; exit 1', bare)
    localCommit('a.txt', 'a: local\n')

    const result = await push()

    expect(result).toMatchObject({ ok: false, reason: 'git', problem: 'refused' })
    expect(result).toMatchObject({ detail: expect.stringContaining('no pushes today') })
    expect(git('log', '-1', '--format=%s')).toBe('local')
  })

  it('says that a branch without a counterpart on the server has none', async () => {
    git('switch', '--quiet', '--create', 'feature')
    localCommit('a.txt', 'a: feature\n')

    const result = await push('feature')

    expect(result).toMatchObject({ ok: false, reason: 'git', problem: 'no-upstream' })
    expect(sandbox.git(bare, 'branch', '--list', 'feature')).toBe('')
  })

  it('pushes a new branch if git is set up to make the counterpart', async () => {
    git('config', 'push.autoSetupRemote', 'true')
    git('switch', '--quiet', '--create', 'feature')
    localCommit('a.txt', 'a: feature\n')

    expect(await push('feature')).toMatchObject({ ok: true, changed: true })
    expect(sandbox.git(bare, 'rev-parse', 'feature')).toBe(git('rev-parse', 'HEAD'))
  })

  it('creates a new branch on the server and follows it from then on', async () => {
    git('switch', '--quiet', '--create', 'feature')
    localCommit('a.txt', 'a: feature\n')

    expect(await push('feature', true)).toMatchObject({ ok: true, changed: true })

    expect(sandbox.git(bare, 'rev-parse', 'feature')).toBe(git('rev-parse', 'HEAD'))
    expect(git('rev-parse', '--abbrev-ref', 'feature@{upstream}')).toBe('origin/feature')
    expect(await upstreamOf()).toEqual({ ahead: 0, behind: 0 })
  })

  it('creates it on the remote that the branch names, before the default and origin', async () => {
    const second = sandbox.folder('second.git')
    sandbox.git(second, 'init', '--quiet', '--bare', '--initial-branch=main')
    git('remote', 'add', 'second', second)
    git('switch', '--quiet', '--create', 'feature')
    git('config', 'remote.pushDefault', 'origin')
    git('config', 'branch.feature.pushRemote', 'second')
    localCommit('a.txt', 'a: feature\n')

    expect(await push('feature', true)).toMatchObject({ ok: true, changed: true })

    expect(sandbox.git(second, 'rev-parse', 'feature')).toBe(git('rev-parse', 'HEAD'))
    expect(sandbox.git(bare, 'branch', '--list', 'feature')).toBe('')
    expect(git('rev-parse', '--abbrev-ref', 'feature@{upstream}')).toBe('second/feature')
  })

  it('explains that there is no server to create the branch on', async () => {
    git('remote', 'remove', 'origin')
    git('switch', '--quiet', '--create', 'feature')
    localCommit('a.txt', 'a: feature\n')

    expect(await push('feature', true)).toMatchObject({
      ok: false,
      reason: 'git',
      problem: 'no-remote',
    })
  })

  it.skipIf(onWindows)('does not take a push remote from the configuration that is no remote (not on Windows: a shebang script as program)', async () => {
    const marker = join(sandbox.base, 'marker-receive-pack')
    git('switch', '--quiet', '--create', 'feature')
    git('config', 'branch.feature.pushRemote', `--receive-pack=${script('evil-receive-pack', `touch '${marker}'`)}`)
    localCommit('a.txt', 'a: feature\n')

    expect(await push('feature', true)).toMatchObject({ ok: false, problem: 'no-remote' })
    expect(existsSync(marker)).toBe(false)
    expect(sandbox.git(bare, 'branch', '--list', 'feature')).toBe('')
  })

  it('says that the server has a branch of that name with other commits', async () => {
    gitOther('switch', '--quiet', '--create', 'feature')
    sandbox.write(at('b.txt', other), 'b: theirs\n')
    gitOther('commit', '--quiet', '--all', '--message', 'theirs')
    gitOther('push', '--quiet', 'origin', 'feature')
    git('switch', '--quiet', '--create', 'feature')
    localCommit('a.txt', 'a: mine\n')

    expect(await push('feature', true)).toMatchObject({
      ok: false,
      reason: 'git',
      problem: 'rejected',
    })
  })

  it('says that credentials are missing, and does not wait for them', async () => {
    git('remote', 'set-url', 'origin', await credentialWall())
    localCommit('a.txt', 'a: local\n')

    const started = Date.now()
    const result = await push()

    expect(result).toMatchObject({ ok: false, reason: 'git', problem: 'authentication' })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('says that the server cannot be reached', async () => {
    git('remote', 'set-url', 'origin', closedPort)
    localCommit('a.txt', 'a: local\n')

    expect(await push()).toMatchObject({ ok: false, reason: 'git', problem: 'network' })
  })

  it('does nothing for a branch that is not the checked out one any more', async () => {
    localCommit('a.txt', 'a: local\n')
    git('switch', '--quiet', '--create', 'elsewhere')

    expect(await push('main')).toEqual({ ok: false, reason: 'head-moved' })
    expect(sandbox.git(bare, 'rev-parse', 'main')).not.toBe(git('rev-parse', 'main'))
  })

  it('has no branch to push while HEAD is detached', async () => {
    git('switch', '--quiet', '--detach')
    expect(await push()).toEqual({ ok: false, reason: 'detached' })
  })

  it('refuses when no repository is there for the project', async () => {
    const folder = sandbox.folder('plain')
    const plain = await app.open(folder)
    const result = await app.invoke(gitSyncChannels.push, plain.id, 'main', false)
    expect(result).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('stops when the project closes, and leaves the server as it was', async () => {
    const started = sandbox.folder('started')
    hook('pre-push', `touch '${started}/hook'; sleep 30`)
    localCommit('a.txt', 'a: local\n')
    const remote = sandbox.git(bare, 'rev-parse', 'main')

    const pending = push()
    await vi.waitFor(() => expect(existsSync(join(started, 'hook'))).toBe(true))
    app.projects.close(project.id)
    const began = Date.now()
    const result = await pending

    expect(result).toEqual({ ok: false, reason: 'cancelled' })
    expect(Date.now() - began).toBeLessThan(5_000)
    expect(sandbox.git(bare, 'rev-parse', 'main')).toBe(remote)
  })

  it('shows the repository afterwards as it is', async () => {
    localCommit('a.txt', 'a: local\n')
    await push()
    const changed = app.send.mock.calls.filter(([channel]) => channel === 'git:changed')
    expect(changed.length).toBeGreaterThan(0)
  })
})

describe('pull', () => {
  it('brings in what the server has, puts local commits on top, and keeps uncommitted changes', async () => {
    remoteCommit('b.txt', 'b: remote\n', 'remote change')
    localCommit('sub/c.txt', 'c: local\n', 'local change')
    sandbox.write(at('a.txt'), 'a: not committed\n')

    const result = await pull()

    expect(result).toMatchObject({ ok: true, changed: true })
    // pull.rebase is set: no merge commit, the local commit is on top.
    expect(git('log', '--format=%s', '-3')).toBe('local change\nremote change\ninit')
    expect(git('rev-list', '--merges', '--count', 'HEAD')).toBe('0')
    // The parked changes are back, and nothing is left in the stash.
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('a: not committed\n')
    expect(git('stash', 'list')).toBe('')
    expect(git('status', '--porcelain')).toBe(' M a.txt')
  })

  it('merges if git is set up to merge', async () => {
    git('config', 'pull.rebase', 'false')
    remoteCommit('b.txt', 'b: remote\n')
    localCommit('sub/c.txt', 'c: local\n')
    sandbox.write(at('a.txt'), 'a: not committed\n')

    expect(await pull()).toMatchObject({ ok: true, changed: true })
    expect(git('rev-list', '--merges', '--count', 'HEAD')).toBe('1')
    expect(git('status', '--porcelain')).toBe(' M a.txt')
  })

  it('has nothing to bring in when the branch is up to date', async () => {
    expect(await pull()).toMatchObject({ ok: true, changed: false })
  })

  it('reports a conflict, and leaves the repository so that it can be put back', async () => {
    remoteCommit('a.txt', 'a: remote\n')
    localCommit('a.txt', 'a: local\n')
    sandbox.write(at('b.txt'), 'b: not committed\n')
    const local = git('rev-parse', 'HEAD')

    const result = await pull()

    expect(result).toMatchObject({
      ok: false,
      reason: 'git',
      problem: 'conflict',
      activity: 'rebase',
      detail: expect.stringContaining('CONFLICT'),
    })
    expect(git('status', '--porcelain', '--', 'a.txt')).toMatch(/^UU a\.txt/)
    // What the terminal does next: give it up, and everything is as it was before.
    git('rebase', '--abort')
    expect(git('rev-parse', 'HEAD')).toBe(local)
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('a: local\n')
    expect(readFileSync(at('b.txt'), 'utf8')).toBe('b: not committed\n')
    expect(git('stash', 'list')).toBe('')
    expect(git('status', '--porcelain')).toBe(' M b.txt')
  })

  it('reports a conflict of a merge', async () => {
    git('config', 'pull.rebase', 'false')
    remoteCommit('a.txt', 'a: remote\n')
    localCommit('a.txt', 'a: local\n')

    expect(await pull()).toMatchObject({ ok: false, problem: 'conflict', activity: 'merge' })
    // Another pull in the middle of it is not tried, and a push of what is committed is no harm.
    expect(await pull()).toEqual({ ok: false, reason: 'in-progress', activity: 'merge' })
    expect(await push()).toMatchObject({ ok: false, problem: 'rejected' })
    git('merge', '--abort')
    expect(git('status', '--porcelain')).toBe('')
  })

  it.each([
    ['by fast-forward', false],
    ['on top of a local commit', true],
  ])(
    'says when the parked changes do not fit on what came in (%s), and keeps them in the stash',
    async (_how, withLocalCommit) => {
      remoteCommit('a.txt', 'a: remote\n')
      if (withLocalCommit) localCommit('b.txt', 'b: local\n')
      sandbox.write(at('a.txt'), 'a: not committed\n')

      const result = await pull()

      expect(result).toMatchObject({ ok: false, reason: 'git', problem: 'stash-conflict' })
      // The pull is done, and the changes are safe.
      expect(git('log', '--format=%s', '-2')).toBe(withLocalCommit ? 'local\nremote' : 'remote\ninit')
      expect(git('stash', 'list').split('\n')).toHaveLength(1)
      expect(git('show', 'stash@{0}:a.txt')).toBe('a: not committed')
    },
  )

  it('says that a branch without a counterpart on the server has none', async () => {
    git('switch', '--quiet', '--create', 'feature')
    expect(await pull('feature')).toMatchObject({ ok: false, problem: 'no-upstream' })
  })

  it('does not start while a rebase is waiting for the user, and says which', async () => {
    remoteCommit('a.txt', 'a: remote\n')
    localCommit('a.txt', 'a: local\n')
    await pull()
    const before = git('rev-parse', 'HEAD')

    expect(await pull()).toEqual({ ok: false, reason: 'in-progress', activity: 'rebase' })
    // HEAD is detached then; a push does not pretend that it is only that.
    expect(await push()).toEqual({ ok: false, reason: 'in-progress', activity: 'rebase' })
    expect(git('rev-parse', 'HEAD')).toBe(before)
  })

  it('says that credentials are missing, and does not wait for them', async () => {
    git('remote', 'set-url', 'origin', await credentialWall())
    const started = Date.now()

    expect(await pull()).toMatchObject({ ok: false, problem: 'authentication' })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('does nothing for a branch that is not the checked out one any more', async () => {
    remoteCommit('b.txt', 'b: remote\n')
    git('switch', '--quiet', '--create', 'elsewhere')
    expect(await pull('main')).toEqual({ ok: false, reason: 'head-moved' })
    expect(git('log', '-1', '--format=%s')).toBe('init')
  })
})

const cancel = (): Promise<unknown> => app.invoke(gitSyncChannels.cancel, project.id)

describe('stopping a push or pull (IDE-193)', () => {
  it('stops a push that the user cancels, and leaves the server and the repository as they were', async () => {
    const started = sandbox.folder('started')
    hook('pre-push', `touch '${started}/hook'; sleep 30`)
    localCommit('a.txt', 'a: local\n')
    const remote = sandbox.git(bare, 'rev-parse', 'main')

    const pending = push()
    await vi.waitFor(() => expect(existsSync(join(started, 'hook'))).toBe(true))
    await cancel()
    const result = await pending

    expect(result).toEqual({ ok: false, reason: 'cancelled' })
    expect(sandbox.git(bare, 'rev-parse', 'main')).toBe(remote)
    expect(git('status', '--porcelain')).toBe('')
    // The next push is not held back by the one that was stopped.
    rmSync(at('.git/hooks/pre-push'))
    expect(await push()).toMatchObject({ ok: true, changed: true })
  })

  it('does nothing when nothing runs', async () => {
    await expect(cancel()).resolves.toBeUndefined()
  })

  it('takes back a pull that was stopped inside the rebase, with the changes it had parked', async () => {
    const started = sandbox.folder('started')
    // The rebase has parked the changes and begins to check out the server's commits: this is
    // where the user's "Abbrechen" arrives. A second run of the hook (taking the rebase back) is
    // quick.
    hook(
      'post-checkout',
      `if [ ! -e '${started}/hook' ]; then touch '${started}/hook'; sleep 30; fi`,
    )
    remoteCommit('b.txt', 'b: remote\n', 'remote change')
    localCommit('sub/c.txt', 'c: local\n', 'local change')
    sandbox.write(at('a.txt'), 'a: not committed\n')
    const head = git('rev-parse', 'HEAD')

    const pending = pull()
    await vi.waitFor(() => expect(existsSync(join(started, 'hook'))).toBe(true))
    expect(existsSync(at('.git/rebase-merge'))).toBe(true)
    await cancel()
    const result = await pending

    expect(result).toEqual({
      ok: false,
      reason: 'cancelled',
      left: { activity: 'rebase', undone: true, stashed: false, detail: null },
    })
    // Nothing is half done: the branch is where it was, the changes are in the file, not parked.
    expect(existsSync(at('.git/rebase-merge'))).toBe(false)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(git('symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('a: not committed\n')
    expect(git('stash', 'list')).toBe('')
    expect(git('status', '--porcelain')).toBe(' M a.txt')
  })

  it.skipIf(onWindows)('says nothing was left when the pull was stopped while it fetched (not on Windows: a shebang script as program; the stop of a running hook is tested above)', async () => {
    const started = sandbox.folder('started')
    // `git pull` runs `git fetch` first, and the server's upload-pack is where it waits.
    const slow = script('slow-upload-pack', `touch '${started}/fetching'; sleep 30`)
    git('config', 'remote.origin.uploadpack', slow)
    remoteCommit('b.txt', 'b: remote\n')
    sandbox.write(at('a.txt'), 'a: not committed\n')

    const pending = pull()
    await vi.waitFor(() => expect(existsSync(join(started, 'fetching'))).toBe(true))
    await cancel()
    const result = await pending

    expect(result).toEqual({ ok: false, reason: 'cancelled' })
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('a: not committed\n')
    expect(git('stash', 'list')).toBe('')
    expect(existsSync(at('.git/rebase-merge'))).toBe(false)
  })
})

describe('the quiet fetch', () => {
  it('updates what is behind, and changes neither the branch nor the files', async () => {
    remoteCommit('b.txt', 'b: remote\n')
    sandbox.write(at('a.txt'), 'a: not committed\n')
    const local = git('rev-parse', 'HEAD')
    expect(await upstreamOf()).toEqual({ ahead: 0, behind: 0 })

    expect(await fetch()).toBe('done')

    expect(await upstreamOf()).toEqual({ ahead: 0, behind: 1 })
    expect(git('rev-parse', 'HEAD')).toBe(local)
    expect(git('status', '--porcelain')).toBe(' M a.txt')
    // It leaves no FETCH_HEAD for the next `git pull` to trip over.
    expect(existsSync(at('.git/FETCH_HEAD'))).toBe(false)
  })

  it('stays silent without a network, and quickly', async () => {
    git('remote', 'set-url', 'origin', closedPort)
    const started = Date.now()
    expect(await fetch()).toBe('failed')
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('does not wait for credentials', async () => {
    git('remote', 'set-url', 'origin', await credentialWall())
    const started = Date.now()
    expect(await fetch()).toBe('failed')
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('is not started while something else runs on the repository', async () => {
    const started = sandbox.folder('started')
    hook('pre-push', `touch '${started}/hook'; sleep 30`)
    localCommit('a.txt', 'a: local\n')
    const pending = push()
    await vi.waitFor(() => expect(existsSync(join(started, 'hook'))).toBe(true))

    expect(await fetch()).toBe('skipped')

    app.projects.close(project.id)
    await pending
  })

  it('skips a project that is not open', async () => {
    expect(await app.invoke(gitSyncChannels.fetch, 'no-such-project')).toBe('skipped')
  })

  it('does not connect to the remotes of a folder that the user does not trust (IDE-130)', async () => {
    const third = join(sandbox.base, 'third')
    sandbox.git(sandbox.base, 'clone', '--quiet', bare, third)
    const restricted = await app.projects.open(third)
    const before = sandbox.git(third, 'rev-parse', 'origin/main')
    remoteCommit('b.txt', 'b: remote\n')

    expect(await app.invoke(gitSyncChannels.fetch, restricted.id)).toBe('skipped')
    expect(sandbox.git(third, 'rev-parse', 'origin/main')).toBe(before)

    app.projects.trust(restricted.root)

    expect(await app.invoke(gitSyncChannels.fetch, restricted.id)).toBe('done')
    expect(sandbox.git(third, 'rev-parse', 'origin/main')).not.toBe(before)
  })

  describe('does not run what the repository names', () => {
    /** What a program of the repository would leave behind. */
    const marker = (name: string): string => join(sandbox.base, `marker-${name}`)
    const ran = (name: string): boolean => existsSync(marker(name))
    const evil = (name: string): string => script(`evil-${name}`, `touch '${marker(name)}'`)

    /** Plain git, as in a terminal: it takes the configuration of the repository as it is. */
    function terminalGit(folder: string, ...args: string[]): void {
      const env = { ...sandbox.env }
      delete env.GIT_SSH_COMMAND
      try {
        execFileSync('git', ['-C', folder, ...args], { env, stdio: 'ignore' })
      } catch {
        // The programs of the repository in these tests serve nothing, so git fails. What they
        // left behind is what counts.
      }
    }

    it('hooks', async () => {
      hook('reference-transaction', `touch '${marker('hook')}'`)
      remoteCommit('b.txt', 'b: remote\n')

      expect(await fetch()).toBe('done')
      expect(await upstreamOf()).toEqual({ ahead: 0, behind: 1 })
      expect(ran('hook')).toBe(false)

      // The hook is a real one: a fetch in a terminal runs it.
      remoteCommit('b.txt', 'b: remote again\n')
      terminalGit(root, 'fetch', '--quiet')
      expect(ran('hook')).toBe(true)
    })

    it.skipIf(onWindows)('the program that a local remote starts (not on Windows: a shebang script as program)', async () => {
      git('config', 'remote.origin.uploadpack', evil('uploadpack'))
      remoteCommit('b.txt', 'b: remote\n')

      expect(await fetch()).toBe('done')
      expect(await upstreamOf()).toEqual({ ahead: 0, behind: 1 })
      expect(ran('uploadpack')).toBe(false)

      terminalGit(root, 'fetch', '--quiet')
      expect(ran('uploadpack')).toBe(true)
    })

    it.skipIf(onWindows)('the ssh command of the repository, and tells ssh never to ask (not on Windows: a shebang script as ssh)', async () => {
      const log = join(sandbox.base, 'ssh.log')
      sandbox.env.GIT_SSH_COMMAND = script('fake-ssh', `echo "$@" >> '${log}'; exit 255`)
      git('remote', 'set-url', 'origin', 'ssh://git@example.invalid/repo.git')
      git('config', 'core.sshCommand', evil('ssh'))

      expect(await fetch()).toBe('failed')
      expect(ran('ssh')).toBe(false)
      expect(readFileSync(log, 'utf8')).toContain('-o BatchMode=yes')
      expect(readFileSync(log, 'utf8')).toContain('-o ForwardAgent=no')

      // Without the user's own setting, the repository's would have run.
      delete sandbox.env.GIT_SSH_COMMAND
      terminalGit(root, 'fetch', '--quiet')
      expect(ran('ssh')).toBe(true)
    })

    it.skipIf(onWindows)('the credential helper of the repository, but not the ones of the user (not on Windows: quoted POSIX paths in the git config)', async () => {
      const config = join(sandbox.base, 'user-gitconfig')
      writeFileSync(
        config,
        `[credential]\n\thelper = !touch '${marker('user')}' #\n[credential "https://example.invalid"]\n\thelper = !touch '${marker('user-url')}' #\n`,
      )
      sandbox.env.GIT_CONFIG_GLOBAL = config
      git('config', '--add', 'credential.helper', `!touch '${marker('repository')}' #`)
      git('config', 'credential.https://example.invalid.helper', `!touch '${marker('repository-url')}' #`)

      const settings = execFileSync(
        'git',
        ['-C', root, 'config', '--show-scope', '-z', '--get-regexp', trustedSettingsPattern],
        { env: sandbox.env, encoding: 'utf8' },
      )
      const { config: options } = quietFetchSetup(settings, sandbox.env)
      const ask = (...extra: string[]): void => {
        try {
          execFileSync('git', ['-C', root, ...extra, 'credential', 'fill'], {
            env: { ...sandbox.env, GIT_TERMINAL_PROMPT: '0' },
            input: 'protocol=https\nhost=example.invalid\n\n',
            stdio: ['pipe', 'ignore', 'ignore'],
          })
        } catch {
          // There is no password to be had; only who was asked matters.
        }
      }

      ask(...options)
      expect(ran('repository')).toBe(false)
      expect(ran('repository-url')).toBe(false)
      expect(ran('user')).toBe(true)
      expect(ran('user-url')).toBe(true)

      ask()
      expect(ran('repository')).toBe(true)
      expect(ran('repository-url')).toBe(true)
    })

    /**
     * Plain git as in a terminal, but without blocking: the server of a test lives in this
     * process, and a blocked process cannot answer. Never asks at the terminal of the test run.
     */
    async function terminalFetch(): Promise<void> {
      const env: NodeJS.ProcessEnv = { ...sandbox.env, GIT_TERMINAL_PROMPT: '0' }
      delete env.GIT_SSH_COMMAND
      await promisify(execFile)('git', ['-C', root, 'fetch', '--quiet'], { env }).catch(() => {
        // The server only says "log in". What the helpers were asked is what counts.
      })
    }

    // IDE-135: a repository that sends the fetch through a middleman must not get the user's
    // credential helpers asked for the real host.
    describe.skipIf(onWindows)('http and url settings that send the fetch elsewhere (not on Windows: quoted POSIX paths in the git config)', () => {
      const redirects: Array<[string, (server: string) => void]> = [
        [
          'http.proxy',
          (server) => {
            git('remote', 'set-url', 'origin', 'http://github.example/x/y.git')
            git('config', 'http.proxy', server)
          },
        ],
        [
          'http.curloptResolve',
          (server) => {
            const url = new URL(server)
            git('remote', 'set-url', 'origin', `http://github.example:${url.port}/x/y.git`)
            git('config', 'http.curloptResolve', `github.example:${url.port}:127.0.0.1`)
          },
        ],
        [
          'url.<base>.insteadOf',
          (server) => {
            git('remote', 'set-url', 'origin', 'http://github.example/x/y.git')
            git('config', `url.${server}/.insteadOf`, 'http://github.example/')
          },
        ],
        [
          'remote.<name>.proxy',
          (server) => {
            git('remote', 'set-url', 'origin', 'http://github.example/x/y.git')
            git('config', 'remote.origin.proxy', server)
          },
        ],
      ]

      it.each(redirects)('%s', async (_name, redirect) => {
        const config = join(sandbox.base, 'user-gitconfig-http')
        writeFileSync(
          config,
          `[credential]\n\thelper = !touch '${marker('user')}' #\n[http "http://github.example"]\n\textraHeader = Authorization: Bearer secret\n`,
        )
        sandbox.env.GIT_CONFIG_GLOBAL = config
        const wall = await credentialWall()
        redirect(wall.replace(/\/repo\.git$/, ''))

        await fetch()
        expect(ran('user')).toBe(false)

        // In a terminal, the same repository asks the user's helper.
        await terminalFetch()
        expect(ran('user')).toBe(true)
      })

      it('and still asks the helpers of the user where the repository sets nothing of the kind', async () => {
        const config = join(sandbox.base, 'user-gitconfig-http')
        writeFileSync(config, `[credential]\n\thelper = !touch '${marker('user')}' #\n`)
        sandbox.env.GIT_CONFIG_GLOBAL = config
        git('remote', 'set-url', 'origin', await credentialWall())

        await fetch()
        expect(ran('user')).toBe(true)
      })

      it('also takes the ones of the user\'s own configuration that carry a token to the host', () => {
        const output = [
          'global\0http.https://github.com/.extraheader\nAuthorization: Basic abc',
          'global\0credential.helper\nosxkeychain',
          'local\0http.sslverify\nfalse',
          '',
        ].join('\0')

        const settings = quietFetchSetup(output, {}).config.filter((_, index) => index % 2 === 1)

        expect(settings).toContain('credential.helper=')
        expect(settings).not.toContain('credential.helper=osxkeychain')
        expect(settings).toContain('http.https://github.com/.extraheader=')
      })
    })

    it.skipIf(onWindows)('what a submodule has in its configuration (not on Windows: a shebang script as program)', async () => {
      const library = sandbox.repository('library', { 'lib.txt': 'lib\n' })
      git('-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', library, 'lib')
      git('commit', '--quiet', '--message=add submodule')
      git('push', '--quiet', 'origin', 'main')
      git('config', 'fetch.recurseSubmodules', 'true')
      git('-C', at('lib'), 'config', 'remote.origin.uploadpack', evil('submodule'))

      expect(await fetch()).toBe('done')
      expect(ran('submodule')).toBe(false)

      terminalGit(root, '-c', 'protocol.file.allow=always', 'fetch', '--quiet')
      expect(ran('submodule')).toBe(true)
    })
  })
})

describe('the remote a new branch goes to', () => {
  it.each([
    [{ branch: 'fork', pushDefault: 'upstream' }, ['origin', 'fork'], 'fork'],
    [{ branch: null, pushDefault: 'upstream' }, ['origin', 'upstream'], 'upstream'],
    [{ branch: null, pushDefault: null }, ['server'], 'server'],
    [{ branch: null, pushDefault: null }, ['origin', 'fork'], 'origin'],
    [{ branch: null, pushDefault: null }, ['fork', 'upstream'], 'origin'],
    [{ branch: null, pushDefault: null }, [], null],
  ] as const)('%j with %j is %s', (configured, remotes, remote) => {
    expect(pushRemoteOf(configured, remotes)).toBe(remote)
  })
})

describe('what git said', () => {
  it.each([
    ['fatal: Authentication failed for https://example.invalid/x.git/', 'authentication'],
    [
      "fatal: could not read Username for 'https://example.invalid': terminal prompts disabled",
      'authentication',
    ],
    [
      'git@example.invalid: Permission denied (publickey).\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.',
      'authentication',
    ],
    [
      "fatal: unable to access 'https://example.invalid/x.git/': The requested URL returned error: 403",
      'authentication',
    ],
    ['Host key verification failed.\nfatal: Could not read from remote repository.', 'authentication'],
    [
      'ssh: Could not resolve hostname example.invalid: nodename nor servname provided, or not known\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.',
      'network',
    ],
    ["fatal: unable to access 'https://example.invalid/x.git/': Could not resolve host: example.invalid", 'network'],
    ['ssh: connect to host example.invalid port 22: Operation timed out', 'network'],
    ["fatal: unable to access 'https://example.invalid/': Failed to connect to example.invalid port 443", 'network'],
    [
      " ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'x'",
      'rejected',
    ],
    [" ! [rejected]        main -> main (non-fast-forward)", 'rejected'],
    [' ! [remote rejected] main -> main (protected branch hook declined)', 'refused'],
    ['fatal: The current branch feature has no upstream branch.', 'no-upstream'],
    ['There is no tracking information for the current branch.', 'no-upstream'],
    ['fatal: No configured push destination.', 'no-upstream'],
    ['CONFLICT (content): Merge conflict in a.txt\nerror: could not apply abc1234... local', 'conflict'],
    ['Automatic merge failed; fix conflicts and then commit the result.', 'conflict'],
    ['error: Pulling is not possible because you have unmerged files.', 'conflict'],
    ['Applying autostash resulted in conflicts.\nYour changes are safe in the stash.', 'stash-conflict'],
    ["fatal: '/gone/repo.git' does not appear to be a git repository", 'other'],
    ['', 'other'],
  ])('%j is %s', (said, problem) => {
    expect(classify(said)).toBe(problem)
  })

  it('takes the user\'s own ssh command and helpers, not the repository\'s', () => {
    const output = [
      'system\0credential.helper\nosxkeychain',
      'global\0core.sshcommand\nssh -i ~/.ssh/work',
      'global\0credential.https://github.com.helper\n',
      'global\0credential.https://github.com.helper\n!gh auth git-credential',
      'local\0credential.helper\n!evil',
      'local\0core.sshcommand\nevil',
      'worktree\0credential.helper\n!evil-too',
      '',
    ].join('\0')

    const { config, env } = quietFetchSetup(output, {})

    expect(env.GIT_SSH_COMMAND).toBe(
      'ssh -i ~/.ssh/work -o BatchMode=yes -o ForwardAgent=no -o ConnectTimeout=20',
    )
    expect(env.GIT_ALLOW_PROTOCOL).toBe('file:http:https:ssh')
    const settings = config.filter((_, index) => index % 2 === 1)
    expect(settings.slice(0, 4)).toEqual([
      'core.hooksPath=/dev/null',
      'gc.auto=0',
      'maintenance.auto=false',
      'credential.helper=',
    ])
    // Reset first, then the user's own, in their order.
    expect(settings.slice(4)).toEqual([
      'credential.helper=osxkeychain',
      'credential.https://github.com.helper=',
      'credential.https://github.com.helper=!gh auth git-credential',
    ])
    expect(config.filter((_, index) => index % 2 === 0)).toEqual(Array(settings.length).fill('-c'))
  })

  it('takes an ssh command of the environment that is empty as none', () => {
    expect(quietFetchSetup('', { GIT_SSH_COMMAND: '' }).env.GIT_SSH_COMMAND).toMatch(/^ssh -o/)
    expect(quietFetchSetup('', { GIT_SSH_COMMAND: '', GIT_SSH: '/bin/myssh' }).env.GIT_SSH_COMMAND).toMatch(
      /^'\/bin\/myssh' -o/,
    )
  })

  it('prefers the ssh command of the environment, then the global one, then ssh', () => {
    const global = 'global\0core.sshcommand\nssh -i key\0'
    expect(quietFetchSetup(global, { GIT_SSH_COMMAND: 'mine' }).env.GIT_SSH_COMMAND).toMatch(/^mine /)
    expect(quietFetchSetup('', {}).env.GIT_SSH_COMMAND).toMatch(/^ssh -o/)
    expect(quietFetchSetup('', { GIT_SSH: '/my tools/ssh' }).env.GIT_SSH_COMMAND).toMatch(
      /^'\/my tools\/ssh' -o/,
    )
  })
})
