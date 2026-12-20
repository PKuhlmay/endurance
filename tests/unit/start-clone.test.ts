import { createPinia, setActivePinia } from 'pinia'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { createProjectRegistry, type ProjectRegistry } from '../../src/main/projects/registry'
import { cloneAddressProblem, folderNameProblem } from '../../src/main/start/checks'
import { parseProgress, startClone, type CloneRequest } from '../../src/main/start/clone'
import { registerStartHandlers, type StartHandlers } from '../../src/main/start/ipc'
import { createRepository } from '../../src/main/start/new-project'
import { createRecentProjects } from '../../src/main/start/recent'
import { folderNameFor } from '../../src/renderer/src/components/start/folder-name'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import { useStartStore } from '../../src/renderer/src/stores/start'
import {
  startChannels,
  type CloneProgress,
  type NewProjectResult,
  type StartApi,
} from '../../src/shared/start'
import { resolve as writeOut, type LocalizedText } from '../../src/shared/i18n'
import { signalTreeNow } from '../../src/main/platform'
import { onWindows } from './mac-only'

// Real, but watched: the removal after a cancel must not be the synchronous one (IDE-179).
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, rmSync: vi.fn(actual.rmSync) }
})

// Real too: whether quitting kills git in the way that waits (on Windows taskkill), IDE-179.
vi.mock('../../src/main/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/platform')>()
  return { ...actual, signalTreeNow: vi.fn(actual.signalTreeNow) }
})

/** The sentence a text reads in German, so that the assertions keep asserting the words. */
const words = (text: LocalizedText | null): string | null =>
  text === null ? null : writeOut('de', text)

/** A result with the texts of its `message` and `phase` written out in German. */
function inGerman(result: object): Record<string, unknown> {
  const isText = (value: unknown): value is LocalizedText =>
    typeof value === 'string' || (typeof value === 'object' && value !== null && 'key' in value)
  return Object.fromEntries(
    Object.entries(result).map(([key, value]) => [
      key,
      (key === 'message' || key === 'phase') && isText(value) ? writeOut('de', value) : value,
    ]),
  )
}

let base: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-clone-')))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rmSync(base, { recursive: true, force: true })
})

function folder(...parts: string[]): string {
  const path = join(base, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

function file(path: string, content: string, mode = 0o644): string {
  writeFileSync(path, content)
  chmodSync(path, mode)
  return path
}

/** An environment without the user's Git configuration. */
function gitEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '',
    HOME: folder('home'),
    // Homebrew's git is translated, and picks the system language even without LANG.
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    ...extra,
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: 'pipe' }).trim()
}

/** A bare repository with one commit that holds `readme.txt`. */
function bareRepository(): string {
  const source = folder('source')
  git(source, 'init', '--quiet', '--initial-branch=main')
  writeFileSync(join(source, 'readme.txt'), 'hello\n')
  git(source, 'add', '.')
  git(source, 'commit', '--quiet', '-m', 'first')
  git(base, 'clone', '--quiet', '--bare', source, 'bare.git')
  return join(base, 'bare.git')
}

/**
 * A stand-in for git, as the only one on PATH. `$last` is its last argument (the folder to
 * clone into), `$FAKE` a folder for what the test wants to know.
 */
function fakeGit(script: string): Record<string, string> {
  const bin = folder('fake-bin')
  file(join(bin, 'git'), `#!/bin/sh\nfor last; do :; done\n${script}\n`, 0o755)
  return gitEnv({ PATH: `${bin}:/usr/bin:/bin`, FAKE: folder('fake') })
}

/** Writes part of a clone, starts a helper process like git does, and then hangs. */
const hangingClone = `
mkdir "$last/.git" && echo partial > "$last/.git/partial"
printf 'Receiving objects:  42%% (42/100)\\r' >&2
sleep 30 &
echo $! > "$FAKE/helper.tmp" && mv "$FAKE/helper.tmp" "$FAKE/helper.pid"
wait`

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function helperPid(env: Record<string, string>): Promise<number> {
  const path = join(env.FAKE ?? '', 'helper.pid')
  await vi.waitFor(() => expect(existsSync(path)).toBe(true), { timeout: 3000 })
  return Number(readFileSync(path, 'utf8'))
}

describe('address to clone', () => {
  it.each([
    'https://example.com/team/app.git',
    'HTTPS://example.com/team/app.git',
    'http://localhost:3000/app',
    'ssh://git@example.com:2222/team/app.git',
    'git://example.com/app.git',
    'file:///Users/p/repos/app.git',
    'git@github.com:team/app.git',
    'my-server:repos/app',
    '/Users/p/repos/app.git',
    '/Users/p/folder with spaces/a:b',
  ])('accepts "%s"', (address) => {
    expect(cloneAddressProblem(address)).toBeNull()
  })

  it.each([
    ['', 'Bitte gib eine Adresse ein'],
    ['-x', '„-“'],
    ['--upload-pack=touch /tmp/x', '„-“'],
    ['-oProxyCommand=x:y', '„-“'],
    ['ext::sh -c id', '„::“'],
    ['EXT::sh -c id', '„::“'],
    ['fd::17', '„::“'],
    ['anything::https://example.com', '„::“'],
    ['ext://sh -c id', 'Protokoll „ext“'],
    ['codecommit://repository', 'Protokoll „codecommit“'],
    ['ssh://-oProxyCommand=x/y', '„-“'],
    ['ssh://git@-oProxyCommand=x/y', '„-“'],
    ['git@-oProxyCommand=x:y', '„-“'],
    ['app', 'vollständige Adresse'],
    ['../app', 'vollständige Adresse'],
    ['./a:b', 'vollständige Adresse'],
    ['~/repos/app', 'vollständige Adresse'],
    ['https://example.com/a\nb', 'Zeichen'],
    ['https://example.com/a\0b', 'Zeichen'],
  ])('refuses "%s"', (address, reason) => {
    expect(words(cloneAddressProblem(address))).toContain(reason)
  })
})

describe('name of a new folder', () => {
  it.each(['app', '.dotfiles', 'My App', 'a..b', '-leading-dash', 'Büro', 'x'.repeat(255)])(
    'accepts "%s"',
    (name) => expect(folderNameProblem(name)).toBeNull(),
  )

  it.each([
    '',
    '.',
    '..',
    'a/b',
    '/etc',
    '../up',
    'a\0b',
    'a\nb',
    // Cloned into this name, a repository would turn the folder around it into one of its own.
    '.git',
    '.GIT',
    'x'.repeat(256),
    'ü'.repeat(128),
  ])('refuses "%s"', (name) => {
    expect(words(folderNameProblem(name))).toEqual(expect.any(String))
  })

  it.each([
    ['https://github.com/team/app.git', 'app'],
    ['https://github.com/team/app', 'app'],
    ['https://github.com/team/app/', 'app'],
    ['  git@github.com:team/app.git  ', 'app'],
    ['my-server:app', 'app'],
    ['/Users/p/repos/bare.git/', 'bare'],
    ['/Users/p/checkout/.git', 'checkout'],
    ['file:///Users/p/repos/bare.git', 'bare'],
    ['ssh://git@example.com:2222', 'example.com'],
    ['https://example.com/', 'example.com'],
    ['', ''],
    ['https://example.com/..', ''],
    ['/', ''],
  ])('is taken from the address: "%s" gives "%s"', (address, name) => {
    expect(folderNameFor(address)).toBe(name)
  })
})

describe('progress of git', () => {
  it.each([
    ['Receiving objects:  45% (450/1000), 1.20 MiB | 2.00 MiB/s', 'Objekte werden empfangen', 45],
    ['remote: Counting objects: 100% (3/3), done.', 'Der Server zählt Objekte', 100],
    ['remote: Compressing objects:  50% (1/2)', 'Der Server komprimiert Objekte', 50],
    ['Resolving deltas:   0% (0/5)', 'Änderungen werden zusammengesetzt', 0],
    ['Updating files:  20% (1/5)', 'Dateien werden ausgecheckt', 20],
    ['Something new:   7% (1/14)', 'Something new', 7],
  ])('reads "%s"', (line, phase, percent) => {
    expect(inGerman(parseProgress(line) ?? {})).toEqual({ phase, percent })
  })

  it.each([
    "Cloning into '/tmp/x'...",
    'remote: Total 3 (delta 0), reused 0 (delta 0)',
    'fatal: repository not found',
    'warning: 100% sure',
    '',
  ])('is not in "%s"', (line) => {
    expect(parseProgress(line)).toBeNull()
    // The same function does read progress, so the null above means something.
    expect(parseProgress('Receiving objects:  1% (1/100)')).not.toBeNull()
  })
})

describe('cloning', () => {
  let parent: string
  let target: string
  let progress: CloneProgress[]

  beforeEach(() => {
    parent = folder('clones')
    target = join(parent, 'app')
    progress = []
  })

  const clone = (address: string, options: Partial<CloneRequest> = {}) =>
    startClone({
      address,
      target,
      env: gitEnv(),
      onProgress: (step) => progress.push(step),
      ...options,
    })

  it('clones a local repository into the new folder', async () => {
    const bare = bareRepository()

    const outcome = await clone(bare).done

    expect(outcome).toEqual({ status: 'cloned' })
    expect(readFileSync(join(target, 'readme.txt'), 'utf8')).toBe('hello\n')
    expect(git(target, 'remote', 'get-url', 'origin')).toBe(bare)
    expect(git(target, 'status', '--porcelain')).toBe('')
    expect(readdirSync(parent), 'nothing else is left behind').toEqual(['app'])
  })

  it('gives the folder the same permissions as any new folder', async () => {
    const reference = folder('reference')

    expect(await clone(bareRepository()).done).toEqual({ status: 'cloned' })

    expect(existsSync(target)).toBe(true)
    expect(statSync(target).mode).toBe(statSync(reference).mode)
  })

  it('reports progress in German', async () => {
    await clone(pathToFileURL(bareRepository()).href).done

    expect(progress.map(inGerman)).toContainEqual({ phase: 'Objekte werden empfangen', percent: 100 })
  })

  it('may use a folder that is there and empty', async () => {
    mkdirSync(target)

    expect(await clone(bareRepository()).done).toEqual({ status: 'cloned' })
    expect(existsSync(join(target, 'readme.txt'))).toBe(true)
  })

  // Windows does not rename onto a folder, not even an empty one, and fails with EPERM (IDE-154).
  // The file system is injected so that macOS shows what Windows does; the test above runs the
  // real thing, also on the Windows runner of the CI, where only the real rename can fail.
  const windowsRename = (log: string[]): NonNullable<CloneRequest['fileSystem']> => ({
    rmdirSync,
    renameSync(from, to) {
      log.push(`rename ${basename(from.toString()).slice(0, 17)} -> ${basename(to.toString())}`)
      if (existsSync(to)) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
      renameSync(from, to)
    },
  })

  it('clones into an empty folder although the rename cannot replace it, as on Windows', async () => {
    mkdirSync(target)
    const log: string[] = []

    const outcome = await clone(bareRepository(), { fileSystem: windowsRename(log) }).done

    expect(outcome).toEqual({ status: 'cloned' })
    expect(existsSync(join(target, 'readme.txt'))).toBe(true)
    expect(log).toEqual(['rename .endurance-clone- -> app'])
  })

  it('tries the rename again when Windows holds the files for a moment, and keeps the clone', async () => {
    let failures = 2
    const log: string[] = []
    const held: NonNullable<CloneRequest['fileSystem']> = {
      rmdirSync,
      renameSync(from, to) {
        log.push('rename')
        if (failures-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
        renameSync(from, to)
      },
    }

    const outcome = await clone(bareRepository(), { fileSystem: held, retryMs: 1 }).done

    expect(outcome).toEqual({ status: 'cloned' })
    expect(log).toEqual(['rename', 'rename', 'rename'])
    expect(existsSync(join(target, 'readme.txt'))).toBe(true)
  })

  it('gives up after a few tries and says that the folder could not be placed', async () => {
    const held: NonNullable<CloneRequest['fileSystem']> = {
      rmdirSync,
      renameSync() {
        throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' })
      },
    }

    const outcome = await clone(bareRepository(), { fileSystem: held, retryMs: 1 }).done

    expect(outcome).toMatchObject({ status: 'failed' })
    expect(existsSync(target)).toBe(false)
  })

  it.each([
    ['a folder with a file', () => file(join(folder('clones', 'app'), 'mine.txt'), 'keep')],
    ['a folder with a hidden file', () => file(join(folder('clones', 'app'), '.DS_Store'), 'keep')],
    ['a file', () => file(join(base, 'clones', 'app'), 'keep')],
  ])('never touches %s in the way', async (_case, occupy) => {
    const kept = occupy()

    const outcome = await clone(bareRepository()).done

    expect(inGerman(outcome)).toEqual({
      status: 'failed',
      message: `Dort gibt es schon etwas mit diesem Namen, und es ist kein leerer Ordner: ${target}`,
      detail: null,
    })
    expect(readFileSync(kept, 'utf8')).toBe('keep')
    expect(readdirSync(parent)).toEqual(['app'])
  })

  it('does not clone through a link', async () => {
    const elsewhere = folder('elsewhere')
    symlinkSync(elsewhere, target)

    expect(await clone(bareRepository()).done).toMatchObject({ status: 'failed' })
    expect(lstatSync(target).isSymbolicLink()).toBe(true)
    expect(readdirSync(elsewhere)).toEqual([])
  })

  it("passes on git's message and leaves nothing behind", async () => {
    const missing = join(base, 'no-such.git')

    const outcome = await clone(missing).done

    expect(inGerman(outcome)).toEqual({
      status: 'failed',
      message: 'Klonen fehlgeschlagen.',
      // git for Windows words it differently, and says more.
      detail: onWindows
        ? expect.stringContaining(missing)
        : `fatal: repository '${missing}' does not exist`,
    })
    expect(readdirSync(parent)).toEqual([])
  })

  it('leaves an empty folder as it was when cloning fails', async () => {
    mkdirSync(target)

    expect(await clone(join(base, 'no-such.git')).done).toMatchObject({ status: 'failed' })
    expect(readdirSync(parent)).toEqual(['app'])
    expect(readdirSync(target)).toEqual([])
  })

  it.skipIf(onWindows)('does not show its temporary folder in a message (not on Windows: a fake git that is a shell script)', async () => {
    const env = fakeGit(`echo "Cloning into '$last'..." >&2
echo "error: cannot write $last/file" >&2
exit 128`)

    const outcome = await clone('/some/repository', { env }).done

    expect(outcome).toMatchObject({ detail: `error: cannot write ${target}/file` })
  })

  it.skipIf(onWindows)('keeps what appeared at the target while git was running (not on Windows: a fake git that is a shell script)', async () => {
    const env = fakeGit(`mkdir "$FAKE/../clones/app"; echo keep > "$FAKE/../clones/app/mine.txt"
echo cloned > "$last/readme.txt"`)

    const outcome = await clone('/some/repository', { env }).done

    expect(outcome).toMatchObject({ status: 'failed' })
    expect(readFileSync(join(target, 'mine.txt'), 'utf8')).toBe('keep\n')
    expect(readdirSync(target)).toEqual(['mine.txt'])
    expect(readdirSync(parent)).toEqual(['app'])
  })

  it('says so when the parent folder is gone', async () => {
    rmSync(parent, { recursive: true })

    const outcome = await clone(bareRepository()).done

    expect(inGerman(outcome)).toMatchObject({
      status: 'failed',
      message: 'Im Zielordner konnte nichts angelegt werden.',
      detail: expect.stringContaining('ENOENT'),
    })
    expect(existsSync(parent)).toBe(false)
  })

  it('says so when there is no git', async () => {
    const outcome = await clone('/some/repository', { env: { PATH: folder('empty') } }).done

    expect(inGerman(outcome)).toMatchObject({ status: 'failed', message: 'git wurde nicht gefunden.' })
    expect(readdirSync(parent)).toEqual([])
  })

  it.skipIf(onWindows)('gives git the address after "--", and an environment that cannot ask (not on Windows: a fake git that is a shell script)', async () => {
    const env: Record<string, string> = {
      ...fakeGit(`env > "$FAKE/env"; printf '%s\\n' "$@" > "$FAKE/args"; exit 1`),
      GIT_ASKPASS: '/usr/bin/true',
      GIT_DIR: '/somewhere/.git',
      GIT_ALLOW_PROTOCOL: 'ext',
    }

    await clone('https://example.com/app.git', { env }).done

    expect(existsSync(join(env.FAKE ?? '', 'args')), 'git was run').toBe(true)
    const args = readFileSync(join(env.FAKE ?? '', 'args'), 'utf8').trim().split('\n')
    expect(args.slice(0, 4)).toEqual(['clone', '--progress', '--', 'https://example.com/app.git'])
    expect(args).toHaveLength(5)
    const seen = readFileSync(join(env.FAKE ?? '', 'env'), 'utf8').split('\n')
    expect(seen).toEqual(
      expect.arrayContaining([
        'GIT_TERMINAL_PROMPT=0',
        'GIT_ASKPASS=',
        'SSH_ASKPASS_REQUIRE=never',
        'GCM_INTERACTIVE=never',
        'GIT_ALLOW_PROTOCOL=file:git:http:https:ssh',
      ]),
    )
    expect(seen.filter((line) => line.startsWith('GIT_DIR='))).toEqual([])
  })

  it('runs no remote helper, also if the Git configuration leads to one', async () => {
    const marker = join(base, 'helper-ran')
    const config = file(
      join(base, 'gitconfig'),
      `[protocol "ext"]
\tallow = always
[url "ext::touch ${marker}"]
\tinsteadOf = https://rewritten.invalid/
`,
    )

    const outcome = await clone('https://rewritten.invalid/app', {
      env: gitEnv({ GIT_CONFIG_GLOBAL: config }),
    }).done

    expect(existsSync(marker)).toBe(false)
    expect(outcome).toMatchObject({
      status: 'failed',
      detail: expect.stringContaining("transport 'ext' not allowed"),
    })
  })

  describe.skipIf(onWindows)('from a server that wants a password (not on Windows: an askpass program that is a shell script)', () => {
    let server: Server

    beforeEach(async () => {
      server = createServer((_request, response) => {
        response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="test"' })
        response.end()
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    })
    afterEach(async () => {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    })

    it('fails at once instead of asking, whatever asks otherwise', async () => {
      const marker = join(base, 'asked')
      const askpass = file(join(base, 'askpass'), `#!/bin/sh\ntouch '${marker}'\nsleep 30\n`, 0o755)
      const config = file(join(base, 'gitconfig'), `[core]\n\taskPass = ${askpass}\n`)
      const { port } = server.address() as AddressInfo

      const job = clone(`http://127.0.0.1:${port}/app.git`, {
        env: gitEnv({ GIT_CONFIG_GLOBAL: config, GIT_ASKPASS: askpass, SSH_ASKPASS: askpass }),
      })
      const giveUp = setTimeout(() => job.abandon(), 4000)
      const outcome = await job.done
      clearTimeout(giveUp)

      expect(existsSync(marker), 'nothing was asked').toBe(false)
      expect(inGerman(outcome)).toMatchObject({
        status: 'failed',
        message: expect.stringContaining('Anmeldung'),
        detail: expect.stringContaining('terminal prompts disabled'),
      })
      expect(readdirSync(parent)).toEqual([])
    })
  })

  describe.skipIf(onWindows)('explains a failed login (not on Windows: a fake git that is a shell script)', () => {
    it.each([
      "Schwerwiegend: Authentifizierung fehlgeschlagen für 'https://example.com/app.git/'",
      'git@example.com: Permission denied (publickey).',
    ])('"%s"', async (message) => {
      const env = fakeGit(`cat "$FAKE/message" >&2; exit 128`)
      file(join(env.FAKE ?? '', 'message'), `${message}\n`)

      const outcome = await clone('https://example.com/app.git', { env }).done
      expect(inGerman(outcome)).toEqual({
        status: 'failed',
        message: expect.stringContaining('Die Anmeldung ist nicht möglich'),
        detail: message,
      })
    })
  })

  it.skipIf(onWindows)('explains an unknown SSH host (not on Windows: a fake git that is a shell script)', async () => {
    const env = fakeGit(`echo "Host key verification failed." >&2
echo "fatal: Could not read from remote repository." >&2
exit 128`)

    const outcome = await clone('git@example.com:app.git', { env }).done
    expect(inGerman(outcome)).toEqual({
      status: 'failed',
      message: expect.stringContaining('noch nicht als vertrauenswürdig bestätigt'),
      detail: 'Host key verification failed.\nfatal: Could not read from remote repository.',
    })
  })

  it.skipIf(onWindows)('stops git and its helpers on cancel, and removes what was cloned so far (not on Windows: a fake git that is a shell script, process groups)', async () => {
    const env = fakeGit(hangingClone)
    const job = clone('/some/repository', { env })
    const helper = await helperPid(env)
    await vi.waitFor(() => expect(progress).toHaveLength(1))
    expect(readdirSync(parent)).toHaveLength(1)

    job.cancel()

    expect(await job.done).toEqual({ status: 'cancelled' })
    await vi.waitFor(() => expect(isAlive(helper)).toBe(false))
    expect(readdirSync(parent)).toEqual([])
  })

  it.skipIf(onWindows)('removes the half-made folder after a cancel without blocking the app (not on Windows: a fake git that is a shell script)', async () => {
    const env = fakeGit(hangingClone)
    const job = clone('/some/repository', { env })
    await helperPid(env)
    vi.mocked(rmSync).mockClear()

    job.cancel()
    expect(await job.done).toEqual({ status: 'cancelled' })

    expect(readdirSync(parent)).toEqual([])
    expect(rmSync).not.toHaveBeenCalled()
  })

  it.skipIf(onWindows)('kills a git that does not stop when asked to (not on Windows: a fake git that is a shell script, process groups)', async () => {
    const env = fakeGit(`trap '' TERM\n${hangingClone}`)
    const job = clone('/some/repository', { env, killAfterMs: 200 })
    const helper = await helperPid(env)

    job.cancel()

    const late = new Promise((resolve) => setTimeout(() => resolve('still running'), 3000))
    const outcome = await Promise.race([job.done, late])
    if (outcome === 'still running') job.abandon()
    expect(outcome).toEqual({ status: 'cancelled' })
    await vi.waitFor(() => expect(isAlive(helper)).toBe(false))
    expect(readdirSync(parent)).toEqual([])
  }, 10_000)

  it('cancels before git has started', async () => {
    const job = clone(bareRepository())

    job.cancel()

    expect(await job.done).toEqual({ status: 'cancelled' })
    expect(readdirSync(parent)).toEqual([])
  })

  it.skipIf(onWindows)('cleans up at once when the app quits (not on Windows: a fake git that is a shell script, process groups)', async () => {
    const env = fakeGit(hangingClone)
    mkdirSync(target)
    const job = clone('/some/repository', { env })
    const helper = await helperPid(env)

    vi.mocked(signalTreeNow).mockClear()
    job.abandon()

    // The kill that waits: the folder is removed right after, and the app is about to be gone.
    expect(signalTreeNow).toHaveBeenCalledExactlyOnceWith(expect.any(Number), 'SIGKILL')
    // Without waiting: the app is about to be gone.
    expect(readdirSync(parent)).toEqual(['app'])
    expect(readdirSync(target)).toEqual([])
    await vi.waitFor(() => expect(isAlive(helper)).toBe(false))
    expect(await job.done).toEqual({ status: 'cancelled' })
  })
})

describe('new project', () => {
  it('creates an empty folder with a Git repository', async () => {
    const target = join(base, 'new-app')

    const outcome = await createRepository(target, gitEnv())

    expect(outcome).toEqual({ status: 'created' })
    expect(readdirSync(target)).toEqual(['.git'])
    // git prints "C:/..." on Windows.
    expect(normalize(git(target, 'rev-parse', '--show-toplevel'))).toBe(target)
  })

  it('may use a folder that is there and empty', async () => {
    const target = folder('new-app')

    expect(await createRepository(target, gitEnv())).toEqual({ status: 'created' })
    expect(readdirSync(target)).toEqual(['.git'])
  })

  it('does not touch a folder with something in it, nor a file', async () => {
    const full = folder('full')
    file(join(full, 'mine.txt'), 'keep')
    const plain = file(join(base, 'plain'), 'keep')

    for (const target of [full, plain]) {
      expect(inGerman(await createRepository(target, gitEnv()))).toEqual({
        status: 'failed',
        message: `Dort gibt es schon etwas mit diesem Namen, und es ist kein leerer Ordner: ${target}`,
        detail: null,
      })
    }
    expect(readdirSync(full)).toEqual(['mine.txt'])
    expect(readFileSync(plain, 'utf8')).toBe('keep')
  })

  it('refuses ".git" as a name', async () => {
    const outer = folder('outer')

    expect(await createRepository(join(outer, '.git'), gitEnv())).toMatchObject({
      status: 'failed',
    })
    expect(readdirSync(outer)).toEqual([])
  })

  it('creates no folders on the way', async () => {
    const outcome = await createRepository(join(base, 'no', 'such'), gitEnv())

    expect(inGerman(outcome)).toMatchObject({
      status: 'failed',
      message: 'Der Ordner konnte nicht angelegt werden.',
      detail: expect.stringContaining('ENOENT'),
    })
    expect(existsSync(join(base, 'no'))).toBe(false)
  })

  describe.skipIf(onWindows)('when git fails (not on Windows: a fake git that is a shell script)', () => {
    it.each([
      ['its own folder', false],
      ['only what git made in a folder that was there', true],
    ])('removes %s', async (_case, exists) => {
      const env = fakeGit(`mkdir "$last/.git"; echo "fatal: no space" >&2; exit 128`)
      const target = join(base, 'new-app')
      if (exists) mkdirSync(target)

      const outcome = await createRepository(target, env)

      expect(inGerman(outcome)).toEqual({
        status: 'failed',
        message: 'git init ist fehlgeschlagen.',
        detail: 'fatal: no space',
      })
      expect(existsSync(target)).toBe(exists)
      if (exists) expect(readdirSync(target)).toEqual([])
    })
  })

  it('says so when there is no git', async () => {
    const outcome = await createRepository(join(base, 'new-app'), { PATH: folder('empty') })

    expect(inGerman(outcome)).toMatchObject({ status: 'failed', message: 'git wurde nicht gefunden.' })
    expect(existsSync(join(base, 'new-app'))).toBe(false)
  })
})

describe('start domain: clone and new project', () => {
  let projects: ProjectRegistry
  let handlers: Map<string, { guards: readonly Guard<unknown>[]; run: (...a: unknown[]) => unknown }>
  let domain: StartHandlers
  let sent: [string, unknown][]
  let env: Record<string, string>
  let parent: string
  let chooseCloneParent: Mock<() => Promise<string | null>>
  let chooseNewProject: Mock<() => Promise<string | null>>
  let askTrust: Mock<(root: string) => Promise<boolean>>
  const recentFile = (): string => join(base, 'data', 'recent-projects.json')

  beforeEach(() => {
    projects = createProjectRegistry()
    handlers = new Map()
    sent = []
    env = gitEnv()
    parent = folder('clones')
    chooseCloneParent = vi.fn(async () => parent)
    chooseNewProject = vi.fn(async () => join(base, 'new-app'))
    askTrust = vi.fn(async () => false)
    const ipc: IpcRegistrar = {
      on: () => {},
      handle(channel, guards, handler) {
        handlers.set(channel, {
          guards: guards as readonly Guard<unknown>[],
          run: handler as (...a: unknown[]) => unknown,
        })
      },
    }
    domain = registerStartHandlers(
      { ipc, projects, send: (channel, payload) => sent.push([channel, payload]) },
      {
        recent: createRecentProjects(recentFile()),
        homeDir: base,
        now: () => 1,
        readBranch: async () => null,
        environment: async () => env,
        chooseCloneParent,
        chooseNewProject,
        askTrust,
      },
    )
  })

  async function call<Result>(channel: string, ...args: unknown[]): Promise<Result> {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    return (await handler.run(...args)) as Result
  }
  const choose = (): Promise<string | null> => call(startChannels.chooseCloneFolder)
  const clone = (address: string, name = 'app'): Promise<NewProjectResult> =>
    call(startChannels.clone, address, name)
  const create = (): Promise<NewProjectResult> => call(startChannels.createProject)

  it('takes an address and a folder name for a clone, never a path', () => {
    const guards = (channel: string): readonly Guard<unknown>[] =>
      handlers.get(channel)?.guards ?? []

    expect(guards(startChannels.clone).map((guard) => [guard('text'), guard(1)])).toEqual([
      [true, false],
      [true, false],
    ])
    for (const channel of [
      startChannels.chooseCloneFolder,
      startChannels.cancelClone,
      startChannels.createProject,
    ]) {
      expect(handlers.has(channel), channel).toBe(true)
      expect(guards(channel), channel).toEqual([])
    }
  })

  it('shows the chosen folder, and nothing when the dialog is cancelled', async () => {
    expect(await choose()).toBe(join('~', 'clones'))

    chooseCloneParent.mockResolvedValue(null)

    expect(await choose()).toBeNull()
  })

  it('clones into the chosen folder, opens the project and remembers it', async () => {
    await choose()

    const result = await clone(` ${bareRepository()} `)

    const root = join(parent, 'app')
    expect(result).toMatchObject({ status: 'opened', project: { root, name: 'app' } })
    expect(projects.list().map((project) => project.root)).toEqual([root])
    // The file is JSON, where a backslash is written twice.
    expect(readFileSync(recentFile(), 'utf8')).toContain(JSON.stringify(root).slice(1, -1))
  })

  it('sends the progress to the UI', async () => {
    await choose()

    await clone(pathToFileURL(bareRepository()).href)

    expect(
      sent.map(([channel, payload]) => [channel, typeof payload === 'object' && payload !== null ? inGerman(payload) : payload]),
    ).toContainEqual([startChannels.cloneProgress, { phase: 'Objekte werden empfangen', percent: 100 }])
  })

  it('needs a folder that the user chose, anew after each clone', async () => {
    const bare = bareRepository()
    const noFolder = { status: 'failed', message: 'Bitte wähle zuerst einen Zielordner.' }
    expect(inGerman(await clone(bare))).toMatchObject(noFolder)

    await choose()
    expect(await clone(bare)).toMatchObject({ status: 'opened' })

    expect(inGerman(await clone(bare, 'again'))).toMatchObject(noFolder)
    expect(readdirSync(parent)).toEqual(['app'])
  })

  it('keeps the chosen folder after a failed or refused clone', async () => {
    await choose()

    expect(await clone(join(base, 'no-such.git'))).toMatchObject({ status: 'failed' })
    expect(await clone('ext::sh -c id')).toMatchObject({ status: 'failed' })

    expect(await clone(bareRepository())).toMatchObject({ status: 'opened' })
    expect(chooseCloneParent).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['ext::sh -c id', 'app', '„::“'],
    ['--upload-pack=x', 'app', '„-“'],
    ['https://example.com/app', '../outside', 'Ordnername'],
    ['https://example.com/app', '.git', 'Ordnername'],
    ['https://example.com/app', '', 'Ordnername'],
  ])('refuses "%s" into "%s" before anything runs', async (address, name, reason) => {
    env = fakeGit('touch "$FAKE/ran"')
    await choose()

    const result = await clone(address, name)

    expect(inGerman(result)).toMatchObject({
      status: 'failed',
      message: expect.stringContaining(reason),
    })
    expect(existsSync(join(env.FAKE ?? '', 'ran'))).toBe(false)
    expect(readdirSync(parent)).toEqual([])
    expect(projects.list()).toEqual([])
  })

  it.skipIf(onWindows)('runs one clone at a time, until it is cancelled (not on Windows: a fake git that is a shell script, process groups)', async () => {
    env = fakeGit(hangingClone)
    await choose()
    const first = clone('/some/repository')
    await helperPid(env)

    const late = new Promise((resolve) => setTimeout(() => resolve('started as well'), 2000))
    const second = await Promise.race([clone('/some/repository', 'second'), late])
    if (second === 'started as well') domain.dispose()
    expect(typeof second === 'object' && second !== null ? inGerman(second) : second).toMatchObject({
      status: 'failed',
      message: 'Es wird gerade schon ein Projekt geklont.',
    })
    await call(startChannels.cancelClone)

    expect(await first).toEqual({ status: 'cancelled' })
    expect(readdirSync(parent)).toEqual([])
    expect(projects.list()).toEqual([])
    env = gitEnv()
    expect(await clone(bareRepository())).toMatchObject({ status: 'opened' })
  })

  it('cancels while it is still waiting for the environment', async () => {
    let answer: (value: Record<string, string>) => void = () => {}
    const pending = new Promise<Record<string, string>>((resolve) => (answer = resolve))
    env = pending as unknown as Record<string, string>
    await choose()
    const result = clone(bareRepository())

    await call(startChannels.cancelClone)
    answer(gitEnv())

    expect(await result).toEqual({ status: 'cancelled' })
    expect(readdirSync(parent)).toEqual([])
  })

  it.skipIf(onWindows)('stops a running clone and cleans up when it is disposed of (not on Windows: a fake git that is a shell script, process groups)', async () => {
    env = fakeGit(hangingClone)
    await choose()
    const result = clone('/some/repository')
    const helper = await helperPid(env)

    domain.dispose()

    expect(readdirSync(parent)).toEqual([])
    await vi.waitFor(() => expect(isAlive(helper)).toBe(false))
    expect(await result).toEqual({ status: 'cancelled' })
  })

  it('creates the folder the user names, opens it and remembers it', async () => {
    const result = await create()

    const root = join(base, 'new-app')
    expect(result).toMatchObject({ status: 'opened', project: { root, name: 'new-app' } })
    expect(readdirSync(root)).toEqual(['.git'])
    expect(readFileSync(recentFile(), 'utf8')).toContain(JSON.stringify(root).slice(1, -1))
  })

  it('trusts a new project without asking: the user made it (IDE-130)', async () => {
    const result = await create()

    expect(askTrust).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'opened', project: { name: 'new-app', trusted: true } })
    expect(projects.isFolderTrusted(join(base, 'new-app'))).toBe(true)
  })

  it('asks about a clone, which is somebody else’s code, and opens it restricted after "no"', async () => {
    await choose()

    const result = await clone(bareRepository())

    const root = join(parent, 'app')
    expect(askTrust).toHaveBeenCalledExactlyOnceWith(root)
    expect(result).toMatchObject({ status: 'opened', project: { root, trusted: false } })
    expect(projects.isFolderTrusted(root)).toBe(false)
  })

  it('asks about a clone to a path that was trusted before, and opens it restricted after "no" (IDE-130)', async () => {
    // A trusted folder was deleted, and somebody else’s repository goes to the same place.
    const root = join(realpathSync(parent), 'app')
    projects.trust(root)
    const seenWhenOpened: (boolean | undefined)[] = []
    projects.onDidOpen((project) => seenWhenOpened.push(project.trusted))
    await choose()

    const result = await clone(bareRepository())

    expect(askTrust).toHaveBeenCalledExactlyOnceWith(root)
    expect(result).toMatchObject({ status: 'opened', project: { root, trusted: false } })
    expect(projects.isFolderTrusted(root)).toBe(false)
    // Nothing saw it as trusted, not even for a moment.
    expect(seenWhenOpened).toEqual([false])
  })

  it('trusts a clone after "yes"', async () => {
    askTrust.mockResolvedValue(true)
    await choose()

    const result = await clone(bareRepository())

    expect(result).toMatchObject({ status: 'opened', project: { trusted: true } })
    expect(projects.isFolderTrusted(join(parent, 'app'))).toBe(true)
  })

  it('creates nothing when the dialog is cancelled', async () => {
    chooseNewProject.mockResolvedValue(null)

    expect(await create()).toEqual({ status: 'cancelled' })
    expect(projects.list()).toEqual([])
    expect(chooseNewProject).toHaveBeenCalledTimes(1)
  })

  it('passes on why a project could not be created, and opens nothing', async () => {
    file(join(folder('new-app'), 'mine.txt'), 'keep')

    expect(await create()).toMatchObject({ status: 'failed' })
    expect(projects.list()).toEqual([])
  })

  it('shows only one dialog for a new project at a time', async () => {
    let answer: (value: string | null) => void = () => {}
    chooseNewProject.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const first = create()

    expect(await create()).toEqual({ status: 'cancelled' })
    answer(null)
    await first

    expect(chooseNewProject).toHaveBeenCalledTimes(1)
  })
})

describe('start store: clone and new project', () => {
  type Bridge = { [K in keyof StartApi]: Mock<StartApi[K]> }
  let bridge: Bridge
  let report: ((progress: CloneProgress) => void) | null
  const project = { id: 'id-app', root: '/p/app', name: 'app' }
  const failure = { status: 'failed', message: 'Klonen fehlgeschlagen.', detail: 'fatal' } as const

  beforeEach(() => {
    setActivePinia(createPinia())
    report = null
    bridge = {
      listRecent: vi.fn(async () => []),
      recentBranches: vi.fn(async () => ({})),
      removeRecent: vi.fn(async () => {}),
      chooseCloneFolder: vi.fn(async () => '~/dev'),
      clone: vi.fn(async (): Promise<NewProjectResult> => ({ status: 'opened', project })),
      cancelClone: vi.fn(async () => {}),
      createProject: vi.fn(async (): Promise<NewProjectResult> => ({ status: 'opened', project })),
      onCloneProgress: vi.fn((listener: (progress: CloneProgress) => void) => {
        report = listener
        return () => {
          report = null
        }
      }),
    }
    vi.stubGlobal('window', { endurance: { start: bridge } })
  })

  it('shows a cloned project as a tab', async () => {
    const result = await useStartStore().clone('git@host:app.git', 'app')

    expect(bridge.clone).toHaveBeenCalledWith('git@host:app.git', 'app')
    expect(result).toEqual({ status: 'opened', project })
    expect(useProjectsStore().active).toEqual(project)
  })

  it('has the progress while the clone runs, and not after', async () => {
    let finish: (result: NewProjectResult) => void = () => {}
    bridge.clone.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const store = useStartStore()

    const running = store.clone('address', 'app')
    expect([store.cloning, store.progress]).toEqual([true, null])
    report?.({ phase: 'Objekte werden empfangen', percent: 40 })
    expect(store.progress).toEqual({ phase: 'Objekte werden empfangen', percent: 40 })
    finish(failure)

    expect(await running).toEqual(failure)
    expect([store.cloning, store.progress, report]).toEqual([false, null, null])
    expect(useProjectsStore().projects).toEqual([])
  })

  it('turns a rejected call into a failure', async () => {
    bridge.clone.mockRejectedValue(new Error('blocked'))
    const store = useStartStore()

    expect(inGerman(await store.clone('address', 'app'))).toEqual({
      status: 'failed',
      message: 'Das Klonen ist fehlgeschlagen.',
      detail: null,
    })
    expect(store.cloning).toBe(false)
  })

  it('passes a cancel on', async () => {
    await useStartStore().cancelClone()

    expect(bridge.cancelClone).toHaveBeenCalled()
  })

  it('shows a new project as a tab', async () => {
    expect(await useStartStore().createProject()).toBe(true)
    expect(useProjectsStore().active).toEqual(project)
  })

  it('keeps why a project could not be created, until the next try', async () => {
    bridge.createProject.mockResolvedValueOnce(failure)
    const store = useStartStore()

    expect(await store.createProject()).toBe(false)
    expect(store.createError).toEqual(failure)

    bridge.createProject.mockResolvedValueOnce({ status: 'cancelled' })
    expect(await store.createProject()).toBe(false)
    expect(store.createError).toBeNull()
  })

  it('says so when the call for a new project is rejected', async () => {
    bridge.createProject.mockRejectedValue(new Error('blocked'))
    const store = useStartStore()

    await store.createProject()

    expect(words(store.createError?.message ?? null)).toBe('Das Projekt konnte nicht angelegt werden.')
  })
})
