import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useGitCommitStore, type GitCommitState } from '../../src/renderer/src/stores/git-commit'
import { useGitStore } from '../../src/renderer/src/stores/git'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { GitChange, GitChangeKind, GitStatus, GitStatusApi } from '../../src/shared/git'
import {
  composeCommitMessage,
  ticketFromBranch,
  type CommitRequest,
  type CommitResult,
  type GitCommitApi,
} from '../../src/shared/git-commit'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

const change = (
  name: string,
  kind: GitChangeKind = 'modified',
  extra: Partial<GitChange> = {},
  root = '/p/app',
): GitChange => ({ path: `${root}/${name}`, originalPath: null, kind, repository: null, ...extra })

function repository(
  changes: GitChange[],
  branch: string | null = 'feature/ide-34-commit',
  commit = 'c1',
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

const done: CommitResult = {
  ok: true,
  commit: 'abcdef0123456789',
  addedByHooks: [],
  keptOnDisk: [],
  partlyStaged: [],
  indexProblem: null,
}

let answers: Map<string, GitStatus>
let report: (projectId: string) => void
let commitBridge: Mock<GitCommitApi['commit']>
let templateBridge: Mock<GitCommitApi['commitTemplate']>
let setTemplateBridge: Mock<GitCommitApi['setCommitTemplate']>

beforeEach(() => {
  setActivePinia(createPinia())
  answers = new Map([
    [app.id, repository([change('a.ts'), change('b.ts'), change('c.ts', 'added')])],
    [other.id, repository([change('x.ts', 'modified', {}, '/p/other')], 'main')],
  ])
  commitBridge = vi.fn(async (request: CommitRequest) => {
    // What the real bridge needs: a request that can cross the process border.
    structuredClone(request)
    return done
  })
  // Most of these tests are about the template, so the folder has it on, as one that was known
  // before there was a choice.
  templateBridge = vi.fn(async () => true)
  setTemplateBridge = vi.fn(async () => {})
  const bridge: GitStatusApi & GitCommitApi = {
    commitTemplate: templateBridge,
    setCommitTemplate: setTemplateBridge,
    status: vi.fn(async (id: string) => answers.get(id) ?? { kind: 'no-repository' as const }),
    discard: vi.fn(async () => ({ ok: true as const })),
    onChanged: vi.fn((listener) => {
      report = (projectId) => listener({ projectId })
      return () => {}
    }),
    commit: commitBridge,
  }
  const events = new EventTarget()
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

/** The stores, with the status of the first project read. */
async function opened(id = app.id) {
  const git = useGitStore()
  const commits = useGitCommitStore()
  git.stateOf(id)
  await settled()
  // The draft is read only for the app; the tests set it up the way the form's fields do.
  const state: GitCommitState | undefined = commits.stateOf(id)
  if (!state) throw new Error('no state')
  return { git, commits, state }
}

async function becomes(status: GitStatus, id = app.id): Promise<void> {
  answers.set(id, status)
  report(id)
  await settled()
}

describe('ticketFromBranch', () => {
  it.each([
    ['feature/ide-34-x', 'IDE-34'],
    ['feature/IDE-31-changes', 'IDE-31'],
    ['ide-5-34', 'IDE-5'],
    ['bugfix/ho-1234_fix_the_thing', 'HO-1234'],
    ['nd-12', 'ND-12'],
    ['someone/fm-7/refactor', 'FM-7'],
    ['fix-ide-34', 'IDE-34'],
    ['main', ''],
    ['develop', ''],
    ['feature/login-page', ''],
    ['release/2024-12', ''],
    ['dependabot/npm/vite-8.4.0', ''],
    ['feature/ide-34x', ''],
    ['x-1', ''],
    ['', ''],
  ])('%s -> %j', (branch, ticket) => {
    expect(ticketFromBranch(branch)).toBe(ticket)
  })
})

describe('composeCommitMessage', () => {
  it('writes [TYPE] TICKET - Message with the template', () => {
    expect(composeCommitMessage(true, 'TASK', 'IDE-34', 'Add form')).toBe(
      '[TASK] IDE-34 - Add form\n',
    )
  })
  it('drops the hyphen with the ticket', () => {
    expect(composeCommitMessage(true, 'BUGFIX', '', 'Fix it')).toBe('[BUGFIX] Fix it\n')
    expect(composeCommitMessage(true, 'BUGFIX', '  ', 'Fix it')).toBe('[BUGFIX] Fix it\n')
  })
  it('keeps the lines of a longer message', () => {
    expect(
      composeCommitMessage(true, 'FEATURE', 'A-1', '\nSubject\r\n\r\nBody\n# kept  \n'),
    ).toBe('[FEATURE] A-1 - Subject\n\nBody\n# kept\n')
  })
  it('writes the message as it is without the template (IDE-193)', () => {
    expect(composeCommitMessage(false, 'TASK', 'IDE-34', '\nAdd form\r\n\r\nBody  \n')).toBe(
      'Add form\n\nBody\n',
    )
  })
})

describe('the template of a folder (IDE-193)', () => {
  it('is off until the main process says it is on', async () => {
    templateBridge.mockImplementation(async () => false)
    const { commits, state } = await opened()
    state.message = 'Add the form'

    await commits.commit(app.id)

    expect(state.template).toBe(false)
    expect(commitBridge.mock.calls[0]?.[0].message).toBe('Add the form\n')
  })

  it('follows what the main process kept for the folder', async () => {
    const { state } = await opened()
    expect(templateBridge).toHaveBeenCalledWith(app.id)
    expect(state.template).toBe(true)
  })

  it('is kept by the main process when it is switched, and a late answer does not undo it', async () => {
    let answer: (on: boolean) => void = () => {}
    templateBridge.mockImplementation(() => new Promise<boolean>((resolve) => (answer = resolve)))
    const { commits, state } = await opened()

    commits.setTemplate(app.id, false)
    answer(true)
    await settled()

    expect(state.template).toBe(false)
    expect(setTemplateBridge).toHaveBeenCalledWith(app.id, false)
  })
})

describe('the ticket field', () => {
  it('is prefilled from the branch', async () => {
    const { state } = await opened()
    expect(state.ticket).toBe('IDE-34')
    expect(state.type).toBe('FEATURE')
  })

  it('is empty on a branch without a ticket', async () => {
    const { state } = await opened(other.id)
    expect(state.ticket).toBe('')
  })

  it('keeps what the user typed, also when the status is read again', async () => {
    const { state } = await opened()
    state.ticket = 'HO-9'
    await becomes(repository([change('a.ts')]))
    expect(state.ticket).toBe('HO-9')
  })

  it('keeps a ticket that the user cleared', async () => {
    const { state } = await opened()
    state.ticket = ''
    await becomes(repository([change('a.ts'), change('z.ts')]))
    await becomes(repository([change('a.ts')], 'feature/ide-34-commit', 'c2'))
    expect(state.ticket).toBe('')
  })

  it('takes the ticket of another branch, and keeps its own while HEAD is detached', async () => {
    const { state } = await opened()
    state.ticket = 'HO-9'
    await becomes(repository([change('a.ts')], null, 'c9'))
    expect(state.ticket).toBe('HO-9')
    await becomes(repository([change('a.ts')], 'feature/ide-34-commit'))
    expect(state.ticket).toBe('HO-9')
    await becomes(repository([change('a.ts')], 'bugfix/nd-12-crash'))
    expect(state.ticket).toBe('ND-12')
    await becomes(repository([change('a.ts')], 'main'))
    expect(state.ticket).toBe('')
  })

  it('is filled in for a project that starts on a detached HEAD, once there is a branch', async () => {
    answers.set(app.id, repository([change('a.ts')], null))
    const { state } = await opened()
    expect(state.ticket).toBe('')
    await becomes(repository([change('a.ts')], 'ide-3-x'))
    expect(state.ticket).toBe('IDE-3')
  })
})

describe('drafts', () => {
  it('belong to a project, and stay while another one is in front', async () => {
    const { commits, state } = await opened()
    state.message = 'work in progress'
    state.type = 'BUGFIX'
    useProjectsStore().activate(other.id)
    await settled()
    const second = commits.stateOf(other.id)
    expect(second?.message).toBe('')
    expect(second?.type).toBe('FEATURE')
    useProjectsStore().activate(app.id)
    expect(commits.stateOf(app.id)).toMatchObject({ message: 'work in progress', type: 'BUGFIX' })
  })

  // IDE-197: the form and the push after a commit change the draft through the store.
  it('are changed through the actions of the store', async () => {
    const { commits } = await opened()
    commits.setMessage(app.id, 'Add the form')
    commits.setTicket(app.id, 'HO-9')
    commits.setType(app.id, 'TASK')
    commits.setNotice(app.id, 'Commit made.')
    commits.setFailure(app.id, { text: 'no', detail: null })
    expect(commits.stateOf(app.id)).toMatchObject({
      message: 'Add the form',
      ticket: 'HO-9',
      type: 'TASK',
      notice: 'Commit made.',
      failure: { text: 'no', detail: null },
    })

    commits.setNotice(app.id, null)
    commits.setFailure(app.id, null)
    expect(commits.stateOf(app.id)).toMatchObject({ notice: null, failure: null })
    expect(() => commits.setMessage('nobody', 'x')).not.toThrow()
  })

  it('are gone with the project', async () => {
    const { state } = await opened()
    state.message = 'gone'
    await useProjectsStore().close(app.id)
    useProjectsStore().show([app])
    expect(useGitCommitStore().stateOf(app.id)?.message).toBe('')
  })
})

describe('commit', () => {
  it('sends the composed message, the head and only the checked changes', async () => {
    const { git, commits, state } = await opened()
    state.message = 'Add the form'
    git.setChecked(app.id, '/p/app/b.ts', false)

    const ok = await commits.commit(app.id)

    expect(ok).toBe(true)
    const request: CommitRequest = commitBridge.mock.calls[0]?.[0] as CommitRequest
    expect(request).toEqual({
      projectId: app.id,
      message: '[FEATURE] IDE-34 - Add the form\n',
      head: { branch: 'feature/ide-34-commit', commit: 'c1' },
      changes: [
        { path: '/p/app/a.ts', kind: 'modified', originalPath: null },
        { path: '/p/app/c.ts', kind: 'added', originalPath: null },
      ],
    })
  })

  it('leaves out the hyphen without a ticket, and takes the chosen type', async () => {
    const { commits, state } = await opened()
    state.message = 'Add the form'
    state.ticket = ''
    state.type = 'TASK'
    await commits.commit(app.id)
    expect(commitBridge.mock.calls[0]?.[0].message).toBe('[TASK] Add the form\n')
  })

  it('sends a renamed file with its old name, and a message of several lines as it is', async () => {
    answers.set(
      app.id,
      repository([change('new.ts', 'renamed', { originalPath: '/p/app/old.ts' })]),
    )
    const { commits, state } = await opened()
    state.message = '# Subject\n\nBody\n\n\nMore  '
    await commits.commit(app.id)
    const request = commitBridge.mock.calls[0]?.[0]
    expect(request?.changes).toEqual([
      { path: '/p/app/new.ts', kind: 'renamed', originalPath: '/p/app/old.ts' },
    ])
    expect(request?.message).toBe('[FEATURE] IDE-34 - # Subject\n\nBody\n\n\nMore\n')
  })

  it('clears the message after a commit, keeps type and ticket, and says what was made', async () => {
    const { commits, state } = await opened()
    state.message = 'Add the form'
    state.type = 'BUGFIX'
    state.ticket = 'HO-9'
    const pending = commits.commit(app.id)
    expect(state.committing).toBe(true)
    await pending
    expect(state).toMatchObject({
      message: '',
      type: 'BUGFIX',
      ticket: 'HO-9',
      committing: false,
      failure: null,
      notice: 'Commit abcdef0 erstellt.',
    })
  })

  it('keeps what was typed while the commit ran', async () => {
    const { commits, state } = await opened()
    state.message = 'first'
    commitBridge.mockImplementation(async () => {
      state.message = 'first, and more'
      return done
    })
    await commits.commit(app.id)
    expect(state.message).toBe('first, and more')
  })

  it('reads the status again, so that the committed files are gone', async () => {
    const { commits, state } = await opened()
    state.message = 'x'
    commitBridge.mockImplementation(async () => {
      answers.set(app.id, repository([], 'feature/ide-34-commit', 'c2'))
      return done
    })
    await commits.commit(app.id)
    expect(useGitStore().changesOf(app.id)).toEqual([])
  })

  it('tells about files that a hook added, and files that left the repository', async () => {
    const { commits, state } = await opened()
    state.message = 'x'
    commitBridge.mockResolvedValue({
      ...done,
      addedByHooks: ['gen/a.ts', 'gen/b.ts', 'gen/c.ts', 'gen/d.ts'],
      keptOnDisk: ['.env'],
      indexProblem: 'fatal: Unable to create index.lock',
    })
    await commits.commit(app.id)
    expect(state.notice).toBe(
      [
        'Commit abcdef0 erstellt.',
        '„.env“ ist jetzt aus dem Repository entfernt, liegt aber weiter im Ordner.',
        'Ein Hook hat zusätzlich in den Commit genommen: „gen/a.ts“, „gen/b.ts“, „gen/c.ts“ und 1 weitere.',
        'Der Commit ist da, aber der Index konnte nicht nachgezogen werden. Sieh im Terminal nach.',
        'fatal: Unable to create index.lock',
      ].join('\n'),
    )
  })

  it('says that a file that was staged in part was committed as staged (IDE-190)', async () => {
    const { commits, state } = await opened()
    state.message = 'x'
    commitBridge.mockResolvedValue({ ...done, partlyStaged: ['sub/a.ts'] })
    await commits.commit(app.id)
    expect(state.notice).toBe(
      [
        'Commit abcdef0 erstellt.',
        '„a.ts“ war teilweise vorgemerkt: Im Commit ist nur der vorgemerkte Stand, der Rest steht weiter als Änderung in der Datei.',
      ].join('\n'),
    )
  })

  it('never loses the draft when git refuses, and shows git and the hook in plain text', async () => {
    const { commits, state } = await opened()
    state.message = 'Keep me\nsecond line'
    state.ticket = 'HO-9'
    state.type = 'TASK'
    commitBridge.mockResolvedValue({
      ok: false,
      reason: 'failed',
      detail: 'husky - pre-commit hook exited with code 1\nlint: a.ts is wrong',
    })

    const ok = await commits.commit(app.id)

    expect(ok).toBe(false)
    expect(state).toMatchObject({
      message: 'Keep me\nsecond line',
      ticket: 'HO-9',
      type: 'TASK',
      committing: false,
      notice: null,
      failure: {
        text: 'Der Commit ist nicht zustande gekommen. Deine Nachricht bleibt erhalten.',
        detail: 'husky - pre-commit hook exited with code 1\nlint: a.ts is wrong',
      },
    })
    // The next try starts from a clean slate.
    commitBridge.mockResolvedValue(done)
    expect(await commits.commit(app.id)).toBe(true)
    expect(state.failure).toBeNull()
  })

  it('says so when git said nothing, and when the bridge fails', async () => {
    const { commits, state } = await opened()
    state.message = 'x'
    commitBridge.mockResolvedValue({ ok: false, reason: 'failed', detail: null })
    expect(await commits.commit(app.id)).toBe(false)
    expect(state.failure?.text).toContain('git hat dazu nichts gesagt')
    expect(state.failure?.detail).toBeNull()

    commitBridge.mockRejectedValue(new Error('ipc'))
    expect(await commits.commit(app.id)).toBe(false)
    expect(state.failure?.text).toContain('nicht zustande gekommen')
    expect(state.message).toBe('x')
  })

  it.each([
    // The way out is the button of the area "Änderungen", and the way on is the command (IDE-198).
    ['merge', /Merge.*git commit.*Knopf im Bereich „Änderungen“/],
    ['rebase', /Rebase.*git rebase --continue.*Knopf im Bereich „Änderungen“/],
    ['cherry-pick', /Cherry-Pick.*git cherry-pick --continue.*Knopf im Bereich „Änderungen“/],
  ] as const)('says in German what to do during a %s', async (activity, text) => {
    const { commits, state } = await opened()
    state.message = 'x'
    commitBridge.mockResolvedValue({ ok: false, reason: 'in-progress', activity })
    expect(await commits.commit(app.id)).toBe(false)
    expect(state.failure?.text).toMatch(text)
    expect(state.message).toBe('x')
  })

  it('names the files that are not what the user saw', async () => {
    const { commits, state } = await opened()
    state.message = 'x'
    commitBridge.mockResolvedValue({
      ok: false,
      reason: 'changed',
      paths: ['/p/app/src/a.ts'],
    })
    await commits.commit(app.id)
    expect(state.failure?.text).toBe(
      '„a.ts“ hat sich inzwischen geändert. Es wurde nichts committet. Prüfe die Auswahl und committe dann erneut.',
    )
  })

  it('asks for a message, and for a file, without calling the main process', async () => {
    const { git, commits, state } = await opened()
    expect(await commits.commit(app.id)).toBe(false)
    expect(state.failure?.text).toBe('Schreib zuerst eine Nachricht für den Commit.')
    state.message = '   \n'
    expect(await commits.commit(app.id)).toBe(false)
    expect(state.failure?.text).toBe('Schreib zuerst eine Nachricht für den Commit.')

    state.message = 'x'
    git.setAllChecked(app.id, false)
    expect(await commits.commit(app.id)).toBe(false)
    expect(state.failure?.text).toBe('Wähle mindestens eine Datei für den Commit aus.')
    expect(commitBridge).not.toHaveBeenCalled()
  })

  it('knows whether the form can commit', async () => {
    const { git, commits, state } = await opened()
    expect(commits.canCommit(app.id)).toBe(false)
    state.message = 'x'
    expect(commits.canCommit(app.id)).toBe(true)
    git.setAllChecked(app.id, false)
    expect(commits.canCommit(app.id)).toBe(false)
    git.setAllChecked(app.id, true)
    state.committing = true
    expect(commits.canCommit(app.id)).toBe(false)
  })

  it('does not start a second commit while one runs, and tells a caller whether it worked', async () => {
    const { commits, state } = await opened()
    state.message = 'x'
    let finish: (result: CommitResult) => void = () => {}
    commitBridge.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const first = commits.commit(app.id)
    expect(await commits.commit(app.id)).toBe(false)
    finish(done)
    expect(await first).toBe(true)
    expect(commitBridge).toHaveBeenCalledTimes(1)
  })

  it('does nothing for a project without a repository, and can be dismissed', async () => {
    answers.set(app.id, { kind: 'no-repository' })
    const { commits, state } = await opened()
    state.message = 'x'
    expect(await commits.commit(app.id)).toBe(false)
    expect(commitBridge).not.toHaveBeenCalled()
    state.failure = { text: 'x', detail: null }
    state.notice = 'y'
    commits.dismiss(app.id)
    expect(state).toMatchObject({ failure: null, notice: null })
  })
})
