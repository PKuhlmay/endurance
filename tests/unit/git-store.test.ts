import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type {
  DiscardResult,
  GitChange,
  GitChangeKind,
  GitStatus,
  GitStatusApi,
} from '../../src/shared/git'
import type { GitDiscardApi } from '../../src/shared/git-discard'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

const change = (
  name: string,
  kind: GitChangeKind = 'modified',
  extra: Partial<GitChange> = {},
): GitChange => ({
  path: `/p/app/${name}`,
  originalPath: null,
  kind,
  repository: null,
  ...extra,
})

function repository(
  changes: GitChange[],
  commit = 'c1',
  branch: string | null = 'main',
): GitStatus {
  return {
    kind: 'repository',
    head: { branch, commit },
    upstream: null,
    changes,
    total: changes.length,
    ignored: [],
    untracked: [],
  }
}

/** What the main process would answer, by project. */
let answers: Map<string, GitStatus>
let report: (projectId: string) => void
let focus: () => void
type Bridge = { [K in keyof GitStatusApi]: Mock<GitStatusApi[K]> } & {
  discardMany: Mock<GitDiscardApi['discardMany']>
}
let bridge: Bridge

beforeEach(() => {
  setActivePinia(createPinia())
  answers = new Map([
    [app.id, repository([change('a.ts'), change('b.ts')])],
    [other.id, repository([])],
  ])
  bridge = {
    status: vi.fn(async (id: string) => answers.get(id) ?? { kind: 'no-repository' as const }),
    discard: vi.fn(async (): Promise<DiscardResult> => ({ ok: true })),
    discardMany: vi.fn<GitDiscardApi['discardMany']>(async () => ({
      ok: true,
      discarded: 2,
      skipped: [],
    })),
    onChanged: vi.fn((listener) => {
      report = (projectId) => listener({ projectId, refs: false })
      return () => {}
    }),
  }
  const events = new EventTarget()
  focus = () => events.dispatchEvent(new Event('focus'))
  vi.stubGlobal('window', {
    endurance: { git: bridge, projects: { close: async () => {} } },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useProjectsStore().show([app, other])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function opened() {
  const git = useGitStore()
  git.stateOf(app.id)
  await settled()
  return git
}

/** The main process now answers this, and says that something has changed. */
async function becomes(status: GitStatus, id = app.id): Promise<void> {
  answers.set(id, status)
  report(id)
  await settled()
}

const checked = (): string[] =>
  useGitStore()
    .checkedChanges(app.id)
    .map((each) => each.path.slice('/p/app/'.length))

const asked = (): string[] => bridge.status.mock.calls.map(([id]) => id)

describe('git store: the status', () => {
  it('reports no error for a project that was closed while it was read', async () => {
    let fail: (cause: Error) => void = () => {}
    // Only the first one: closing brings the other project to the front, which is read as well.
    bridge.status.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
    await opened()

    await useProjectsStore().close(app.id)
    fail(new Error(`Project is not open: ${app.id}`))
    await settled()

    expect(console.error).not.toHaveBeenCalled()
  })

  it('reads it when it is first asked for', async () => {
    const git = await opened()

    expect(git.stateOf(app.id)?.status).toEqual(answers.get(app.id))
    expect(asked()).toEqual([app.id])
  })

  it('reads it again when the main process says that it may have changed', async () => {
    const git = await opened()

    await becomes(repository([change('c.ts')]))

    expect(git.stateOf(app.id)?.status).toEqual(repository([change('c.ts')]))
  })

  // IDE-178: the list of a big repository is not sent again when nothing in it has changed.
  it('hands back the version it holds, and keeps its status when the main process finds it unchanged', async () => {
    answers.set(app.id, { ...(answers.get(app.id) as GitStatus & { kind: 'repository' }), version: 'v1' })
    // As the main process does: the same version is not sent again.
    bridge.status.mockImplementation(async (id, known) => {
      const answer = answers.get(id) ?? { kind: 'no-repository' as const }
      return answer.kind === 'repository' && answer.version === known ? { kind: 'unchanged' as const } : answer
    })
    const git = await opened()
    const first = git.stateOf(app.id)?.status
    expect(first).toMatchObject({ kind: 'repository', version: 'v1' })

    report(app.id)
    await settled()

    expect(bridge.status).toHaveBeenLastCalledWith(app.id, 'v1')
    expect(git.stateOf(app.id)?.status).toBe(first)

    await becomes({ ...(repository([change('c.ts')]) as GitStatus & { kind: 'repository' }), version: 'v2' })
    expect(git.stateOf(app.id)?.status).toMatchObject({ version: 'v2' })
    expect(git.changesOf(app.id).map((each) => each.path)).toEqual(['/p/app/c.ts'])
  })

  it('reads one at a time, and once more for what came in between', async () => {
    const answered: (() => void)[] = []
    bridge.status.mockImplementation(
      (id) => new Promise((resolve) => answered.push(() => resolve(answers.get(id) as GitStatus))),
    )
    const git = useGitStore()
    git.stateOf(app.id)
    for (let index = 0; index < 5; index++) report(app.id)
    expect(bridge.status).toHaveBeenCalledTimes(1)

    let done = false
    void git.refresh(app.id).then(() => (done = true))
    answers.set(app.id, repository([change('late.ts')]))
    answered[0]?.()
    await settled()
    expect(bridge.status).toHaveBeenCalledTimes(2)
    expect(done, 'only after a read that began later').toBe(false)
    answered[1]?.()
    await settled()

    expect(done).toBe(true)
    expect(bridge.status).toHaveBeenCalledTimes(2)
    expect(git.stateOf(app.id)?.status).toEqual(repository([change('late.ts')]))
  })

  it('leaves projects behind until they come to the front', async () => {
    const git = await opened()
    git.stateOf(other.id)
    await settled()
    bridge.status.mockClear()

    report(other.id)
    report(other.id)
    await settled()
    expect(asked()).toEqual([])

    useProjectsStore().activate(other.id)
    await nextTick()
    await settled()
    expect(asked()).toEqual([other.id])
  })

  it('looks again when the window gets the focus', async () => {
    await opened()
    bridge.status.mockClear()

    focus()
    await settled()

    expect(asked()).toEqual([app.id])
  })

  it('says when the main process fails', async () => {
    bridge.status.mockRejectedValue(new Error('boom'))
    const git = await opened()

    expect(git.stateOf(app.id)?.status).toMatchObject({ kind: 'error' })
  })

  it('forgets a project that closes, also while its status is read', async () => {
    let answer = (): void => {}
    bridge.status.mockImplementation(
      () => new Promise((resolve) => (answer = () => resolve(repository([])))),
    )
    const git = useGitStore()
    const state = git.stateOf(app.id)

    await useProjectsStore().close(app.id)
    answer()
    await settled()

    expect(state?.status).toBeNull()
    expect(git.stateOf(app.id)).toBeUndefined()
  })
})

describe('git store: what is checked', () => {
  it('checks new changes by default', async () => {
    await opened()
    expect(checked()).toEqual(['a.ts', 'b.ts'])

    await becomes(repository([change('a.ts'), change('b.ts'), change('c.ts', 'added')]))

    expect(checked()).toEqual(['a.ts', 'b.ts', 'c.ts'])
  })

  it('keeps what the user unchecked, across refreshes and project switches', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)

    await becomes(repository([change('a.ts'), change('b.ts'), change('c.ts')]))
    useProjectsStore().activate(other.id)
    await settled()
    useProjectsStore().activate(app.id)
    await settled()

    expect(checked()).toEqual(['b.ts', 'c.ts'])
    git.setChecked(app.id, '/p/app/a.ts', true)
    expect(checked()).toEqual(['a.ts', 'b.ts', 'c.ts'])
  })

  it('keeps it while a file is gone for a while without a new commit', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)

    // Such as a stash that is put back.
    await becomes(repository([]))
    await becomes(repository([change('a.ts')]))

    expect(checked()).toEqual([])
  })

  it('keeps it while a rebase has taken the change away', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)

    await becomes(repository([], 'c2', null))
    await becomes(repository([change('a.ts')], 'c2'))

    expect(checked()).toEqual([])
  })

  it('checks a change again that is new after a commit', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)
    git.setChecked(app.id, '/p/app/b.ts', false)

    // a.ts was committed elsewhere, b.ts was not.
    await becomes(repository([change('b.ts')], 'c2'))
    await becomes(repository([change('a.ts'), change('b.ts')], 'c2'))

    expect(checked()).toEqual(['a.ts'])
  })

  it('keeps it when the repository cannot be read for a moment', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)

    await becomes({ kind: 'error', detail: 'locked' })
    await becomes(repository([change('a.ts')], 'c2'))

    expect(checked()).toEqual([])
  })

  it('keeps it for a file that is renamed', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)

    await becomes(
      repository([change('z.ts', 'renamed', { originalPath: '/p/app/a.ts' }), change('b.ts')]),
    )

    expect(checked()).toEqual(['b.ts'])
  })

  it('never checks a conflict or another repository', async () => {
    answers.set(
      app.id,
      repository([
        change('a.ts', 'conflicted'),
        change('inner', 'added', { repository: 'nested' }),
        change('b.ts'),
      ]),
    )
    const git = await opened()

    expect(checked()).toEqual(['b.ts'])
    git.setChecked(app.id, '/p/app/a.ts', true)
    git.setAllChecked(app.id, true)
    expect(checked()).toEqual(['b.ts'])
  })

  it('checks and unchecks all', async () => {
    const git = await opened()

    git.setAllChecked(app.id, false)
    expect(checked()).toEqual([])
    git.setAllChecked(app.id, true)
    expect(checked()).toEqual(['a.ts', 'b.ts'])
  })

  it('keeps the selection of each project to itself', async () => {
    answers.set(other.id, repository([change('a.ts')]))
    const git = await opened()
    git.setAllChecked(app.id, false)
    git.stateOf(other.id)
    await settled()

    expect(git.checkedChanges(other.id)).toHaveLength(1)
  })
})

describe('git store: discarding', () => {
  it('asks the main process, reads the status again and forgets the choice', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)
    bridge.discard.mockImplementation(async () => {
      answers.set(app.id, repository([change('b.ts')]))
      return { ok: true }
    })

    await expect(git.discard(app.id, '/p/app/a.ts')).resolves.toBe(true)

    expect(bridge.discard).toHaveBeenCalledExactlyOnceWith(app.id, '/p/app/a.ts')
    expect(git.stateOf(app.id)?.status).toEqual(repository([change('b.ts')]))
    await becomes(repository([change('a.ts'), change('b.ts')]))
    expect(checked()).toEqual(['a.ts', 'b.ts'])
  })

  it('says nothing when the user cancels', async () => {
    const git = await opened()
    bridge.discard.mockResolvedValue({ ok: false, reason: 'cancelled' })

    await expect(git.discard(app.id, '/p/app/a.ts')).resolves.toBe(false)

    expect(git.stateOf(app.id)?.error).toBeNull()
  })

  it.each([
    [{ ok: false, reason: 'gone' }, '„a.ts“ hat keine Änderungen mehr.'],
    [{ ok: false, reason: 'changed' }, '„a.ts“ hat sich inzwischen geändert. Nichts wurde verworfen.'],
    [{ ok: false, reason: 'in-the-way' }, '„a.ts“ wurde nicht verworfen: Das würde auch eine andere Änderung überschreiben, etwa eine neue Datei unter dem alten Namen. Verwirf zuerst diese.'],
    [{ ok: false, reason: 'not-possible' }, '„a.ts“ lässt sich hier nicht verwerfen.'],
    [{ ok: false, reason: 'busy' }, 'Es läuft noch eine andere Rückfrage zum Verwerfen.'],
    [{ ok: false, reason: 'failed', detail: 'index.lock', trashed: false }, '„a.ts“ konnte nicht verworfen werden.\nindex.lock'],
    [{ ok: false, reason: 'failed', detail: null, trashed: true }, '„a.ts“ konnte nicht verworfen werden. Die Datei liegt im Papierkorb.'],
  ] as [DiscardResult, string][])('says why nothing happened: %o', async (result, message) => {
    const git = await opened()
    bridge.discard.mockResolvedValue(result)

    await git.discard(app.id, '/p/app/a.ts')

    expect(git.stateOf(app.id)?.error).toBe(message)
    git.dismissError(app.id)
    expect(git.stateOf(app.id)?.error).toBeNull()
  })
})

describe('git store: discarding a folder (IDE-193)', () => {
  const paths = ['/p/app/a.ts', '/p/app/b.ts']

  it('sends all the paths in one request, forgets their choices and reads the status again', async () => {
    const git = await opened()
    git.setChecked(app.id, '/p/app/a.ts', false)
    bridge.discardMany.mockImplementation(async () => {
      answers.set(app.id, repository([]))
      return { ok: true, discarded: 2, skipped: [] }
    })

    await expect(git.discardMany(app.id, paths, 'src')).resolves.toBe(true)

    expect(bridge.discardMany).toHaveBeenCalledExactlyOnceWith(app.id, paths)
    expect(git.stateOf(app.id)?.status).toEqual(repository([]))
    expect(git.stateOf(app.id)?.unchecked.size).toBe(0)
    expect(git.stateOf(app.id)?.error).toBeNull()
  })

  it('says nothing when the user cancels', async () => {
    const git = await opened()
    bridge.discardMany.mockResolvedValue({ ok: false, reason: 'cancelled' })

    await expect(git.discardMany(app.id, paths, 'src')).resolves.toBe(false)

    expect(git.stateOf(app.id)?.error).toBeNull()
  })

  it('tells how many files were left out', async () => {
    const git = await opened()
    bridge.discardMany.mockResolvedValue({ ok: true, discarded: 1, skipped: ['/p/app/b.ts'] })

    await git.discardMany(app.id, paths, 'src')

    expect(git.stateOf(app.id)?.error).toContain('1 Datei wurde ausgelassen')
  })

  it('tells how far it came when it stopped, with git’s or the system’s words', async () => {
    const git = await opened()
    bridge.discardMany.mockResolvedValue({
      ok: false,
      reason: 'failed',
      detail: 'no Trash here',
      discarded: 1,
    })

    await expect(git.discardMany(app.id, paths, 'src')).resolves.toBe(false)

    expect(git.stateOf(app.id)?.error).toBe(
      'Verworfen wurde 1 Datei, dann ging es nicht weiter. Der Rest ist unverändert.\nno Trash here',
    )
  })

  it('names the folder when there was nothing to discard', async () => {
    const git = await opened()
    bridge.discardMany.mockResolvedValue({ ok: false, reason: 'nothing' })

    await git.discardMany(app.id, paths, 'src')

    expect(git.stateOf(app.id)?.error).toBe('In „src“ gibt es nichts, was sich verwerfen ließe.')
  })
})
