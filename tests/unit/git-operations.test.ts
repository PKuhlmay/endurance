import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { filterOverrides, parseConfig } from '../../src/main/git/repository'
import { operationEnvironment, readEnvironment, withConfig } from '../../src/main/git/environment'
import type { GitOperation } from '../../src/main/git/operations'
import { runGitCommand, type GitRunResult } from '../../src/main/git/run'
import { gitChannels } from '../../src/shared/git'
import type { Project } from '../../src/shared/projects'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

let sandbox: Sandbox
let app: GitApp
beforeEach(() => {
  sandbox = createSandbox()
  app = createGitApp(sandbox)
})
afterEach(() => {
  app.dispose()
  sandbox.dispose()
})

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * An alias that starts a shell script, which starts a `sleep` of its own and writes that one's
 * process id to `<name>.pid`: a grandchild of git, which only a signal to the group reaches.
 */
function sleeper(name: string, before = ''): { args: string[]; pid(): Promise<number> } {
  const file = join(sandbox.base, `${name}.pid`)
  const script = `${before}sleep 30 & echo $! > '${file}.new'; mv '${file}.new' '${file}'; wait`
  return {
    args: ['-c', `alias.x=!${script}`, 'x'],
    async pid() {
      await expect.poll(() => existsSync(file), { message: `${name} runs` }).toBe(true)
      return Number(readFileSync(file, 'utf8'))
    },
  }
}

/** The result, or a note that git still runs after this long. */
const within = <Value>(ms: number, result: Promise<Value>): Promise<Value | 'still running'> =>
  Promise.race([result, pause(ms).then(() => 'still running' as const)])

const run = (
  args: string[],
  extra: Partial<Parameters<typeof runGitCommand>[0]> = {},
): Promise<GitRunResult> =>
  runGitCommand({
    args,
    env: sandbox.env,
    timeoutMs: 10_000,
    maxOutputBytes: 1024 * 1024,
    ...extra,
  })

describe('running git', () => {
  it('hands over input and returns output, errors and the exit code', async () => {
    const root = sandbox.repository('r', { a: 'a' })

    expect(await run(['-C', root, 'hash-object', '--stdin'], { input: 'a' })).toMatchObject({
      code: 0,
      failure: null,
      stdout: '2e65efe2a145dda7ee51d1741299f848e5bf752e\n',
    })
    const failed = await run(['-C', root, 'rev-parse', '--verify', 'nothing'])
    expect(failed.code).toBe(128)
    expect(failed.stderr).toContain('fatal')
  })

  it.skipIf(onWindows)('gives git no input, and a process group without a terminal (not on Windows: no process groups, ps or /dev/tty)', async () => {
    const script = 'alias.x=!cat; ps -o pgid= -p $$; (: < /dev/tty) 2>/dev/null || echo no-tty'
    const groupOf = (pid: number): string =>
      execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim()

    const [group = '', tty] = (await run(['-c', script, 'x'])).stdout.split('\n')

    expect(group.trim()).toMatch(/^\d+$/)
    // A group of its own: a session without the terminal that the app may have been started in.
    expect(group.trim()).not.toBe(groupOf(process.pid))
    expect(tty).toBe('no-tty')
  })

  it('stops at too much output', async () => {
    const result = await run(['-c', 'alias.x=!seq 200000', 'x'], { maxOutputBytes: 1000 })

    expect(result).toMatchObject({ code: null, failure: 'too-large', stdout: '' })
  })

  it.skipIf(onWindows)('ends git and what it started when cancelled (not on Windows: needs a signal to a process group)', async () => {
    const abort = new AbortController()
    const slow = sleeper('cancelled')
    const result = run(slow.args, { signal: abort.signal })
    const pid = await slow.pid()

    abort.abort()

    expect(await within(3000, result)).toMatchObject({ failure: 'cancelled' })
    await expect.poll(() => isAlive(pid)).toBe(false)
  })

  it.skipIf(onWindows)('kills what ignores the request to end (not on Windows: needs a signal to a process group)', async () => {
    const slow = sleeper('stubborn', "trap '' TERM; ")
    const result = run(slow.args, { timeoutMs: 1000, killAfterMs: 200 })
    const pid = await slow.pid()

    expect(await within(3000, result)).toMatchObject({ failure: 'timeout' })
    await expect.poll(() => isAlive(pid)).toBe(false)
  })

  it('does not start git for a signal that is aborted already', async () => {
    const result = await run(['init', join(sandbox.base, 'never')], { signal: AbortSignal.abort() })

    expect(result.failure).toBe('cancelled')
    expect(existsSync(join(sandbox.base, 'never'))).toBe(false)
  })

  it('says that git is not there', async () => {
    expect((await run(['version'], { env: { PATH: sandbox.folder('empty') } })).failure).toBe(
      'not-found',
    )
  })

  it('makes sure that nothing can ask', () => {
    const base = { PATH: '/bin', GIT_DIR: '/elsewhere', GIT_ASKPASS: '/ask', GIT_EDITOR: 'vim' }
    const quiet = {
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      SSH_ASKPASS_REQUIRE: 'never',
      GCM_INTERACTIVE: 'never',
    }

    expect(operationEnvironment(base)).toEqual({
      PATH: '/bin',
      ...quiet,
      GIT_EDITOR: 'true',
      GIT_SEQUENCE_EDITOR: 'true',
      GIT_MERGE_AUTOEDIT: 'no',
      GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh',
    })
    expect(readEnvironment(base)).toMatchObject({
      ...quiet,
      GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_LAZY_FETCH: '1',
    })
    expect(readEnvironment(base)).not.toHaveProperty('GIT_DIR')
  })

  it('adds settings after those that the environment has already', () => {
    expect(
      withConfig(
        { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c' },
        [['d.e=f.g', '']],
      ),
    ).toMatchObject({
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'a.b',
      GIT_CONFIG_KEY_1: 'd.e=f.g',
      GIT_CONFIG_VALUE_1: '',
    })
  })

  it('keeps the filters of git-lfs and those that the user has set up too', () => {
    const output = [
      ['local', 'filter.lfs.clean\ngit-lfs clean -- %f'],
      ['local', 'filter.lfs.process\ngit-lfs filter-process'],
      ['global', 'filter.mine.clean\nrun-mine'],
      ['local', 'filter.mine.clean\nrun-mine'],
      ['local', 'filter.mine.required\ntrue'],
      ['global', 'filter.taken.clean\nrun-mine'],
      ['local', 'filter.taken.clean\nrun-other'],
      ['worktree', 'filter.lfs2.smudge\ngit-lfs smudge -- %f; run-other'],
    ]
      .map(([scope, setting]) => `${scope}\0file:.git/config\0${setting}\0`)
      .join('')

    expect(filterOverrides(parseConfig(output)).map(([key, value]) => `${key}=${value}`)).toEqual(
      ['taken', 'lfs2'].flatMap((name) => [
        `filter.${name}.clean=`,
        `filter.${name}.smudge=`,
        `filter.${name}.process=`,
        `filter.${name}.required=false`,
      ]),
    )
  })
})

describe('operations that change a repository', () => {
  let root: string
  let project: Project
  beforeEach(async () => {
    root = sandbox.repository('r', { 'sub/a.txt': 'a' })
    project = await app.open(root)
  })

  /** A task that waits until `finish` is called, and tells what has happened. */
  function held(log: string[], name: string) {
    let finish = (): void => {}
    const gate = new Promise<void>((resolve) => (finish = resolve))
    let operation: GitOperation | undefined
    const task = async (given: GitOperation): Promise<string> => {
      operation = given
      log.push(`start ${name}`)
      await Promise.race([
        gate,
        new Promise((resolve) => given.signal.addEventListener('abort', resolve)),
      ])
      log.push(`end ${name}`)
      return name
    }
    return { task, finish: () => finish(), signal: () => operation?.signal }
  }

  const run = (...args: Parameters<GitApp['git']['operations']['run']>) =>
    app.git.operations.run(...args)

  it('runs one after the other, also across the folders and worktrees of one repository', async () => {
    const tree = join(sandbox.base, 'linked')
    sandbox.git(root, 'worktree', 'add', '--quiet', '-b', 'side', tree)
    const others = [await app.open(join(root, 'sub')), await app.open(tree)]
    const log: string[] = []
    const first = held(log, 'first')
    const rest = [held(log, 'second'), held(log, 'third')]

    const results = [run(project.id, first.task)]
    await expect.poll(() => log).toEqual(['start first'])
    for (const [index, other] of others.entries()) {
      results.push(run(other.id, rest[index]?.task ?? first.task))
    }
    await pause(300)
    expect(log).toEqual(['start first'])

    first.finish()
    rest[0]?.finish()
    rest[1]?.finish()

    expect(await Promise.all(results)).toEqual(
      ['first', 'second', 'third'].map((value) => ({ status: 'done', value })),
    )
    expect(log.map((entry) => entry.split(' ')[0])).toEqual([
      'start',
      'end',
      'start',
      'end',
      'start',
      'end',
    ])
  })

  it('does not hold up another repository', async () => {
    const other = await app.open(sandbox.repository('other', { a: 'a' }))
    const log: string[] = []
    const first = held(log, 'first')
    void run(project.id, first.task)
    await expect.poll(() => log).toEqual(['start first'])

    expect(await run(other.id, async () => 'done')).toEqual({ status: 'done', value: 'done' })
    first.finish()
  })

  it('goes on after a task that failed, and refreshes the status after every task', async () => {
    const failing = run(project.id, async () => {
      throw new Error('boom')
    })
    const next = run(project.id, async () => 'next')

    await expect(failing).rejects.toThrow('boom')
    expect(await next).toEqual({ status: 'done', value: 'next' })
    expect(app.send.mock.calls).toEqual([
      [gitChannels.changed, { projectId: project.id, refs: false }],
      [gitChannels.changed, { projectId: project.id, refs: false }],
    ])
  })

  it('runs git in the top of the working tree, never asking, with input', async () => {
    const sub = await app.open(join(root, 'sub'))

    const outcome = await run(sub.id, async (operation) => {
      const script = 'alias.x=!pwd; cat; echo "$GIT_TERMINAL_PROMPT,$GIT_EDITOR,${GIT_LITERAL_PATHSPECS-unset}"'
      return (await operation.git(['-c', script, 'x'], { input: 'in\n' })).stdout
    })

    // On Windows the shell of git prints "/c/Users/..", the folder of the repository spelled as MSYS does.
    const [folder = '', ...rest] = (outcome.status === 'done' ? String(outcome.value) : '').split('\n')
    const native = onWindows
      ? folder.replace(/^\/([a-z])\//, (_, drive: string) => `${drive.toUpperCase()}:/`).replaceAll('/', '\\')
      : folder
    expect(outcome.status).toBe('done')
    expect(native).toBe(root)
    expect(rest).toEqual(['in', '0,true,unset', ''])
  })

  it('cancels what runs and what waits when the project closes', async () => {
    const log: string[] = []
    const running = held(log, 'running')
    const waiting = held(log, 'waiting')
    const first = run(project.id, running.task)
    await expect.poll(() => log).toEqual(['start running'])
    const second = run(project.id, waiting.task)
    await pause(200)

    app.projects.close(project.id)

    expect(await second).toEqual({ status: 'cancelled' })
    expect(await first).toEqual({ status: 'done', value: 'running' })
    expect(running.signal()?.aborted).toBe(true)
    expect(log).toEqual(['start running', 'end running'])
  })

  it('lets the next one wait for what runs, also if one in between is cancelled', async () => {
    const log: string[] = []
    const running = held(log, 'running')
    const results = [run(project.id, running.task)]
    await expect.poll(() => log).toEqual(['start running'])
    const abort = new AbortController()
    const cancelled = run(project.id, held(log, 'cancelled').task, { signal: abort.signal })
    await pause(200)
    const last = held(log, 'last')
    results.push(run(project.id, last.task))
    await pause(200)

    abort.abort()

    expect(await cancelled).toEqual({ status: 'cancelled' })
    await pause(200)
    expect(log).toEqual(['start running'])
    running.finish()
    last.finish()
    await Promise.all(results)
    expect(log).toEqual(['start running', 'end running', 'start last', 'end last'])
  })

  it('ends a running git when the app quits, at once, and starts nothing afterwards', async () => {
    const slow = sleeper('quit')
    const result = run(project.id, async (operation) => (await operation.git(slow.args)).failure)
    const pid = await slow.pid()

    app.dispose()

    expect(await result).toEqual({ status: 'done', value: 'cancelled' })
    await expect.poll(() => isAlive(pid)).toBe(false)
    const task = vi.fn(async () => 'never')
    expect(await run(project.id, task)).toEqual({ status: 'cancelled' })
    expect(task).not.toHaveBeenCalled()
  })

  it('lets a background operation give way', async () => {
    const log: string[] = []
    const quiet = held(log, 'fetch')
    const background = run(project.id, quiet.task, { background: true })
    await expect.poll(() => log).toEqual(['start fetch'])
    expect(await run(project.id, async () => 'again', { background: true })).toEqual({
      status: 'busy',
    })

    expect(await run(project.id, async () => 'commit')).toEqual({
      status: 'done',
      value: 'commit',
    })
    expect(quiet.signal()?.aborted).toBe(true)
    await background
  })

  it('does not start a background operation while something runs', async () => {
    const log: string[] = []
    const commit = held(log, 'commit')
    const first = run(project.id, commit.task)
    await expect.poll(() => log).toEqual(['start commit'])

    expect(await run(project.id, async () => 'fetch', { background: true })).toEqual({
      status: 'busy',
    })
    expect(commit.signal()?.aborted).toBe(false)
    commit.finish()
    await first
  })

  it('runs nothing for a folder without a repository, and rejects an unknown project', async () => {
    const plain = await app.open(sandbox.folder('plain'))
    const task = vi.fn(async () => 'never')

    expect(await run(plain.id, task)).toEqual({ status: 'unavailable' })
    await expect(run('unknown', task)).rejects.toThrow('not open')
    expect(task).not.toHaveBeenCalled()
  })

  it('never runs a remote helper, also if the repository allows it', async () => {
    const marker = join(sandbox.base, 'ran')
    const helper = sandbox.write(join(sandbox.base, 'helper.sh'), `#!/bin/sh\ntouch '${marker}'\n`)
    chmodSync(helper, 0o755)
    sandbox.git(root, 'config', 'protocol.ext.allow', 'always')
    sandbox.git(root, 'remote', 'add', 'origin', `ext::${helper}`)

    await run(project.id, (operation) => operation.git(['fetch', 'origin']))

    expect(existsSync(marker)).toBe(false)
  })
})
