/**
 * IDE-180: how many git processes an action starts. A `git` that counts its starts stands in
 * front of the real one in PATH, so every process counts, whoever starts it. The numbers are
 * printed so that a change can be measured, and the limits are what the change has reached.
 */
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitDiffChannels, type DiffResult } from '../../src/shared/git-diff'
import { gitLogChannels, type LogResult } from '../../src/shared/git-log'
import { gitWorktreesChannels } from '../../src/shared/git-worktrees'
import { gitMarkersChannels } from '../../src/shared/git-markers'
import { createGitApp, createSandbox, type GitApp, type Sandbox } from './git-fixtures'
import { onWindows } from './mac-only'

describe.skipIf(onWindows)('the git processes of an action (not on Windows: a shell script counts them)', () => {
  let sandbox: Sandbox
  let app: GitApp
  let counts: string

  beforeEach(() => {
    sandbox = createSandbox()
    const bin = sandbox.folder('count-bin')
    counts = join(sandbox.base, 'counts.log')
    writeFileSync(counts, '')
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
    const script = join(bin, 'git')
    writeFileSync(
      script,
      `#!/bin/sh\nprintf '%s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" >> '${counts}'\nexec '${real}' "$@"\n`,
    )
    chmodSync(script, 0o755)
    sandbox.env.PATH = `${bin}:${sandbox.env.PATH}`
  })
  afterEach(() => {
    app.dispose()
    sandbox.dispose()
  })

  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
  const settle = (): Promise<void> => sleep(1100)

  /** The processes started so far, as the command lines. */
  const started = (): string[] => readFileSync(counts, 'utf8').split('\n').filter(Boolean)
  const verbOf = (line: string): string =>
    line.split(' ').find((word, index, words) => index > 0 && !word.startsWith('-') && words[index - 1] !== '-C' && words[index - 1] !== '-c' && !word.startsWith('/')) ?? line
  const summary = (lines: string[]): string => {
    const byVerb = new Map<string, number>()
    for (const line of lines) byVerb.set(verbOf(line), (byVerb.get(verbOf(line)) ?? 0) + 1)
    return [...byVerb].map(([verb, count]) => `${verb}×${count}`).join(' ')
  }

  async function measure<T>(name: string, run: () => Promise<T>): Promise<{ count: number; value: T }> {
    const before = started().length
    const value = await run()
    const lines = started().slice(before)
    console.info(`[IDE-180] ${name}: ${lines.length} git processes (${summary(lines)})`)
    return { count: lines.length, value }
  }

  it('opens 10 tabs: the text of each file to compare with, then its comparison', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [`src/file-${index}.txt`, `line ${index}\n`]),
    )
    const root = sandbox.repository('r', files)
    app = createGitApp(sandbox)
    const project = await app.open(root)
    for (const path of Object.keys(files)) sandbox.write(join(root, path), 'changed\n')
    const paths = Object.keys(files).map((path) => join(root, path))
    // A repository whose config was written a moment ago is looked up again (racy, see
    // `repository-cache.ts`): the project has been open for a while.
    await settle()

    const texts = await measure('10 tabs, committed text of each', () =>
      Promise.all(
        paths.map((path) =>
          app.invoke(gitMarkersChannels.committedText, project.id, path, null),
        ),
      ),
    )
    expect(texts.value).toEqual(Array.from({ length: 10 }, (_, index) => `line ${index}\n`))

    const compared = await measure('10 tabs, working tree comparison of each', () =>
      Promise.all(
        paths.map((path) =>
          app.invoke(gitDiffChannels.read, {
            kind: 'working-tree',
            projectId: project.id,
            path,
            originalPath: null,
          }) as Promise<DiffResult>,
        ),
      ),
    )
    expect(compared.value.every((result) => result.kind === 'compared')).toBe(true)
    // The same files again, as after a change of the status: nothing else is looked up.
    const again = await measure('10 tabs, committed text again', () =>
      Promise.all(
        paths.map((path) => app.invoke(gitMarkersChannels.committedText, project.id, path, null)),
      ),
    )

    // The repository (2) and the one process that reads the objects (1), once for all tabs.
    expect(texts.count).toBeLessThanOrEqual(3)
    // One status per file, and the config once. Nothing of the repository is looked up again.
    expect(compared.count).toBeLessThanOrEqual(11)
    expect(again.count).toBe(0)
  })

  it('counts the changes of four worktrees: the first time, and the next time the window asks', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    const copies = ['one', 'two', 'three', 'four'].map((name) => join(sandbox.base, name))
    for (const copy of copies) sandbox.git(root, 'worktree', 'add', '--quiet', '--detach', copy)
    app = createGitApp(sandbox)
    const project = await app.open(root)
    await settle()
    const asks = () =>
      Promise.all(
        copies.map((copy) => app.invoke(gitWorktreesChannels.changes, project.id, copy)),
      )

    const first = await measure('4 worktrees, counts the first time', asks)
    // The window asks again after the next change. The list of worktrees is shared for a moment.
    await sleep(2100)
    const second = await measure('4 worktrees, counts again', asks)

    expect(first.value).toEqual([0, 0, 0, 0])
    // The project's repository (2), one list of the worktrees, and per worktree its own
    // repository (2) and its status.
    expect(first.count).toBeLessThanOrEqual(2 + 1 + 4 * 3)
    // The list, and the status of each.
    expect(second.count).toBeLessThanOrEqual(1 + 4)
  })

  it('pages through the history: the first page, then four more', async () => {
    const root = sandbox.repository('r', { 'a.txt': 'a\n' })
    // An upstream that is behind, so that the unpushed commits are looked up too.
    const remote = join(sandbox.base, 'remote.git')
    sandbox.git(root, 'clone', '--quiet', '--bare', root, remote)
    sandbox.git(root, 'remote', 'add', 'origin', remote)
    sandbox.git(root, 'fetch', '--quiet', 'origin')
    sandbox.git(root, 'branch', '--set-upstream-to=origin/main', 'main')
    const stream = Array.from(
      { length: 90 },
      (_, index) =>
        `commit refs/heads/main\ncommitter T <t@example.invalid> ${1_700_000_000 + index} +0000\n` +
        `data 3\nc${index % 10}\n${index === 0 ? 'from refs/heads/main^0\n' : ''}\n`,
    ).join('')
    execFileSync('git', ['-C', root, 'fast-import', '--quiet'], { env: sandbox.env, input: stream })
    sandbox.git(root, 'reset', '--quiet', '--hard')
    app = createGitApp(sandbox)
    const project = await app.open(root)
    await settle()
    const page = (head: string | null, skip: number) =>
      app.invoke(gitLogChannels.read, {
        projectId: project.id,
        head,
        skip,
        count: 20,
      }) as Promise<LogResult>

    const first = await measure('history, first page', () => page(null, 0))
    if (first.value.kind !== 'commits') throw new Error(JSON.stringify(first.value))
    const { head } = first.value
    let total = first.count
    for (let skip = 20; skip <= 80; skip += 20) {
      const next = await measure(`history, page from ${skip}`, () => page(head, skip))
      expect(next.value.kind).toBe('commits')
      total += next.count
    }
    console.info(`[IDE-180] history, 5 pages: ${total} git processes`)

    // The first page: the repository (2), the branch, its upstream, the page and the unpushed
    // commits. Each later page: the branch, its upstream and the page.
    expect(first.count).toBeLessThanOrEqual(7)
    expect(total).toBeLessThanOrEqual(7 + 4 * 3)
  })
})
