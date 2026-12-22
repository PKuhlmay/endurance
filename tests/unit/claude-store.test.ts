import { createPinia, setActivePinia } from 'pinia'
import { programStatusReporting } from '../../src/renderer/src/claude/program-status'
import { claudeStatusText } from '../../src/renderer/src/claude/status-text'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useClaudeStore } from '../../src/renderer/src/stores/claude'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type {
  TerminalDisplay,
  TerminalDisplayOptions,
  TerminalContext,
} from '../../src/renderer/src/terminal/display'
import { claudeScrollbackLines } from '../../src/renderer/src/terminal/display'
import { newLineKey } from '../../src/renderer/src/terminal/keys'
import { resolve as german } from '../../src/shared/i18n'
import type { GitCopyMergeApi } from '../../src/shared/git-copy-merge'
import type {
  ClaudeApi,
  CopyNotice,
  CreatedClaudeSession,
  CreatedCopySession,
  OpenedCopy,
  ProjectCopies,
} from '../../src/shared/claude'
import {
  programStatusLimit,
  type ClaudeStatus,
  type ClaudeStatusChange,
} from '../../src/shared/claude-status'
import type { TerminalApi, TerminalExit } from '../../src/shared/terminal'

const displays = vi.hoisted(() => [] as unknown[])

interface FakeDisplay extends TerminalDisplay {
  options: TerminalDisplayOptions
  disposed: boolean
}

// xterm.js needs a real page. The end-to-end tests cover the real display.
vi.mock('../../src/renderer/src/terminal/xterm-display', () => ({
  createTerminalDisplay(options: TerminalDisplayOptions) {
    const display = {
      options,
      size: { cols: 80, rows: 24 },
      receive: () => {},
      notice: () => {},
      setTitle: () => {},
      disposed: false,
      dispose: () => {
        display.disposed = true
      },
    }
    displays.push(display)
    return display
  },
}))

/** The part of xterm.js that takes a handler for an escape sequence. */
function parserOf() {
  const handlers = new Map<number, (data: string) => boolean | Promise<boolean>>()
  const terminal = {
    parser: {
      registerOscHandler(code: number, handler: (data: string) => boolean) {
        handlers.set(code, handler)
        return { dispose: () => {} }
      },
    },
  } as unknown as TerminalContext['terminal']
  return { terminal, osc: (code: number, data: string) => handlers.get(code)?.(data) }
}

describe('OSC 7501 in the terminal of a session', () => {
  function extended() {
    const sent: string[] = []
    const reports: string[] = []
    const { terminal, osc } = parserOf()
    programStatusReporting((data) => reports.push(data))({
      terminal,
      send: (data) => sent.push(data),
    })
    return { sent, reports, osc }
  }

  it('answers the query from inside the handler, so that claude sends reports', () => {
    const { sent, reports, osc } = extended()

    expect(osc(7501, '?')).toBe(true)

    // Already sent when the handler returns: before the answer to whatever claude asks next.
    expect(sent).toEqual(['\x1b]7501;?\x1b\\'])
    expect(reports).toEqual([])
  })

  it('passes a report on, and answers nothing', () => {
    const { sent, reports, osc } = extended()

    expect(osc(7501, 'state=working:app=claude-code')).toBe(true)

    expect(reports).toEqual(['state=working:app=claude-code'])
    expect(sent).toEqual([])
  })

  it('cuts a report that is longer than the main process takes', () => {
    const { reports, osc } = extended()

    void osc(7501, `state=blocked:msg=${'A'.repeat(100_000)}`)

    expect(reports.map((data) => [data.length, data.slice(0, 13)])).toEqual([
      [programStatusLimit, 'state=blocked'],
    ])
  })
})

describe('the words for a status', () => {
  const status = (
    phase: ClaudeStatus['phase'],
    waitingReason: ClaudeStatus['waitingReason'] = null,
  ): ClaudeStatus => ({ phase, waitingReason, errorType: null })

  it.each([
    [status('starting'), 'startet'],
    [status('idle'), 'bereit'],
    [status('working'), 'arbeitet'],
    [status('waiting', 'permission'), 'wartet auf dich (Erlaubnis)'],
    [status('waiting', 'question'), 'wartet auf dich (Rückfrage)'],
    [status('waiting', 'plan'), 'wartet auf dich (Plan prüfen)'],
    [status('waiting', 'auth'), 'wartet auf dich (Anmeldung)'],
    [status('done'), 'fertig'],
    [status('error'), 'Fehler'],
    [status('ended'), 'beendet'],
  ])('%j is "%s"', (given, text) => {
    expect(claudeStatusText(given)).toBe(text)
  })
})

const modifiers = { altKey: false, metaKey: false, ctrlKey: false, shiftKey: false }

describe('the key for a new line in claude', () => {
  it('sends ESC and Return for Shift+Enter', () => {
    expect(newLineKey({ ...modifiers, shiftKey: true, key: 'Enter' })).toBe('\x1b\r')
  })

  it.each([
    ['a plain Enter', {}],
    ['⌥Enter (xterm.js sends the same itself)', { altKey: true }],
    ['Ctrl+Shift+Enter', { shiftKey: true, ctrlKey: true }],
    ['⌘⇧Enter', { shiftKey: true, metaKey: true }],
    ['⌥⇧Enter', { shiftKey: true, altKey: true }],
    ['Shift with another key', { shiftKey: true, key: 'Tab' }],
  ])('leaves %s to xterm.js', (_label, event) => {
    expect(newLineKey({ ...modifiers, key: 'Enter', ...event })).toBeNull()
  })
})

describe('claude store', () => {
  type Bridge<Api> = { [Key in keyof Api]: ReturnType<typeof vi.fn> & Api[Key] }
  let bridge: Bridge<ClaudeApi>
  let mergeCopy: ReturnType<typeof vi.fn<GitCopyMergeApi['mergeCopy']>>
  let terminal: {
    confirmCloseProject: ReturnType<typeof vi.fn<TerminalApi['confirmCloseProject']>>
  }
  let exit: (event: TerminalExit) => void
  /** What the main process tells about the status of sessions. */
  let tell: (change: ClaudeStatusChange) => void
  let created: ((result: CreatedClaudeSession) => void)[]
  let createdCopies: ((result: CreatedCopySession) => void)[]
  /** What the main process says about the copy of a closed session. */
  let notify: (notice: CopyNotice) => void
  let started: () => void
  let failed: (cause: Error) => void
  let projectCalls: string[]
  const projects = ['a', 'b'].map((id) => ({ id, root: `/dev/${id}`, name: id }))
  let next: number

  beforeEach(() => {
    displays.length = 0
    exit = started = failed = () => {}
    tell = () => {}
    created = []
    createdCopies = []
    notify = () => {}
    projectCalls = []
    next = 0
    mergeCopy = vi.fn<GitCopyMergeApi['mergeCopy']>()
    setActivePinia(createPinia())
    bridge = {
      create: vi.fn(
        () => new Promise<CreatedClaudeSession>((resolve) => created.push(resolve)),
      ),
      start: vi.fn(
        () =>
          new Promise<{ title: string }>((resolve, reject) => {
            started = () => resolve({ title: 'Claude' })
            failed = reject
          }),
      ),
      rename: vi.fn(async (_id: string, title: string) => title.trim()),
      close: vi.fn(async () => true),
      reportProgramStatus: vi.fn(),
      onStatusChanged: vi.fn((listener: (change: ClaudeStatusChange) => void) => {
        tell = listener
        return () => {}
      }),
      reportFrontProject: vi.fn(),
      onRevealRequested: vi.fn(() => () => {}),
      list: vi.fn(async () => ({ sessions: [], activeId: null })),
      activate: vi.fn(),
      problem: vi.fn(async () => null),
      restart: vi.fn(async () => {}),
      createInCopy: vi.fn(
        () => new Promise<CreatedCopySession>((resolve) => createdCopies.push(resolve)),
      ),
      copies: vi.fn(async (): Promise<ProjectCopies> => ({ own: null, sessions: {} })),
      openCopy: vi.fn(async (): Promise<OpenedCopy> => ({ status: 'failed', message: 'weg' })),
      onCopyNotice: vi.fn((listener: (notice: CopyNotice) => void) => {
        notify = listener
        return () => {}
      }),
    } as Bridge<ClaudeApi>
    terminal = {
      confirmCloseProject: vi.fn<TerminalApi['confirmCloseProject']>(async () => 'close'),
    }
    const terminalBridge: Partial<TerminalApi> = {
      ...terminal,
      write: () => {},
      resize: () => {},
      acknowledge: () => {},
      onData: () => () => {},
      onExit: (listener) => {
        exit = listener
        return () => {}
      },
    }
    vi.stubGlobal('window', {
      endurance: {
        claude: bridge,
        git: { mergeCopy },
        terminal: terminalBridge,
        projects: { close: async (id: string) => void projectCalls.push(id) },
      },
    })
    useProjectsStore().show(projects)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const store = () => useClaudeStore()
  const tabs = (project = 'a') => store().stateOf(project)?.tabs ?? []
  const titles = (project = 'a') => tabs(project).map((tab) => tab.title)
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))
  const session = (title: string): CreatedClaudeSession => ({
    status: 'created',
    session: { id: `session-${++next}`, title },
  })
  const display = (index = 0): FakeDisplay => {
    const found = displays[index]
    expect(found, `display ${index}`).toBeDefined()
    return found as FakeDisplay
  }

  /** A session as the user gets it: asked for, set up and running. */
  async function open(title = `Sitzung ${next + 1}`, project = 'a'): Promise<string> {
    const asked = store().createSession(project)
    created.at(-1)?.(session(title))
    await asked
    started()
    await settle()
    return tabs(project).at(-1)?.id ?? ''
  }

  it('starts no session by itself', () => {
    expect(store().stateOf('a')).toMatchObject({ tabs: [], activeId: null })
    expect(bridge.create).not.toHaveBeenCalled()
  })

  it('creates a session, starts claude in a terminal of its own and shows it', async () => {
    const asked = store().createSession('a')
    expect(bridge.create).toHaveBeenCalledExactlyOnceWith('a')
    expect(store().stateOf('a')?.creating).toBe(true)

    created[0]?.(session('Sitzung 1'))
    await asked

    const [tab] = tabs()
    expect(tab).toMatchObject({ id: 'session-1', title: 'Sitzung 1', status: 'starting' })
    expect(bridge.start).toHaveBeenCalledExactlyOnceWith('session-1', tab?.terminalId, {
      cols: 80,
      rows: 24,
    })
    expect(store().stateOf('a')).toMatchObject({
      activeId: 'session-1',
      focusRequests: 1,
      creating: false,
    })
    expect(store().displayOf('session-1')).toBe(display())
    expect(display().options.keys).toBe(newLineKey)
    expect(display().options.scrollback).toBe(claudeScrollbackLines)
    expect(claudeScrollbackLines).toBeLessThan(10_000)

    started()
    await settle()

    expect(tabs()).toMatchObject([{ status: 'running' }])
  })

  it('sets up one session at a time, however often it is asked', async () => {
    const asked = store().createSession('a')
    void store().createSession('a')

    expect(bridge.create).toHaveBeenCalledOnce()
    created[0]?.(session('Sitzung 1'))
    await asked
    void store().createSession('a')
    expect(bridge.create).toHaveBeenCalledTimes(2)
  })

  it('keeps several sessions per project, apart from other projects', async () => {
    const one = await open('Sitzung 1')
    const two = await open('Sitzung 2')
    await open('Sitzung 1', 'b')

    expect(titles()).toEqual(['Sitzung 1', 'Sitzung 2'])
    expect(titles('b')).toEqual(['Sitzung 1'])
    expect(store().stateOf('a')?.activeId).toBe(two)

    const before = store().stateOf('a')?.focusRequests ?? 0
    store().activate('a', one)
    expect(store().stateOf('a')).toMatchObject({ activeId: one, focusRequests: before + 1 })
    store().activate('a', two, { focus: false })
    expect(store().stateOf('a')).toMatchObject({ activeId: two, focusRequests: before + 1 })
  })

  it('says that claude is not installed, until an attempt finds it', async () => {
    const asked = store().createSession('a')
    created[0]?.({ status: 'not-installed' })
    await asked

    expect(store().stateOf('a')).toMatchObject({ tabs: [], notInstalled: true, creating: false })
    expect(bridge.start).not.toHaveBeenCalled()

    await open()

    expect(store().stateOf('a')).toMatchObject({ notInstalled: false })
    expect(titles()).toHaveLength(1)
  })

  describe('sessions in copies of their own', () => {
    const inCopy = {
      name: 'charts',
      folder: '/dev/a-kopien/charts',
      branch: 'claude/charts',
      merge: { state: 'none' as const },
    }
    const readyToMerge = {
      ...inCopy,
      merge: { state: 'ready' as const, branch: 'claude/charts', target: 'main' },
    }

    async function openInCopy(): Promise<string> {
      const asked = store().createCopySession('a', 'charts')
      createdCopies.at(-1)?.(session('Sitzung 1'))
      await asked
      started()
      await settle()
      return tabs().at(-1)?.id ?? ''
    }

    it('asks for a copy by its name, then starts and shows the session', async () => {
      const asked = store().createCopySession('a', 'charts')
      expect(bridge.createInCopy).toHaveBeenCalledExactlyOnceWith('a', 'charts')
      expect(store().stateOf('a')?.creating).toBe(true)

      createdCopies[0]?.(session('Sitzung 1'))

      await expect(asked).resolves.toBeNull()
      expect(tabs()).toMatchObject([{ id: 'session-1', title: 'Sitzung 1' }])
      expect(bridge.start).toHaveBeenCalledOnce()
      expect(store().stateOf('a')).toMatchObject({ activeId: 'session-1', creating: false })
    })

    it('gives back why there is no copy, and adds no session', async () => {
      const asked = store().createCopySession('a', '-x')
      createdCopies[0]?.({ status: 'failed', message: 'So nicht.' })

      await expect(asked).resolves.toBe('So nicht.')
      expect(tabs()).toEqual([])
      expect(bridge.start).not.toHaveBeenCalled()
      expect(store().stateOf('a')).toMatchObject({ creating: false })
    })

    it('says so if the request itself fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      bridge.createInCopy.mockRejectedValueOnce(new Error('no'))

      const result = await store().createCopySession('a', 'charts')

      expect(result && german('de', result)).toBe('Die Claude-Sitzung konnte nicht angelegt werden.')
    })

    it('asks where the sessions work, also after a new one', async () => {
      bridge.copies.mockResolvedValue({ own: null, sessions: { 'session-1': inCopy } })

      const id = await openInCopy()

      expect(store().stateOf('a')?.copies.sessions[id]).toEqual(inCopy)
    })

    it('keeps what it has when the answer is the same again, so that nothing is drawn again (IDE-187)', async () => {
      bridge.copies.mockResolvedValue({ own: null, sessions: { s: inCopy } })
      store()
      await settle()
      const view = store().stateOf('a')
      const before = view?.copies

      // A new object, equal in content, would make every view that reads it redraw.
      bridge.copies.mockResolvedValue({ own: null, sessions: { s: { ...inCopy } } })
      await store().refreshCopies('a')
      expect(view?.copies).toBe(before)

      bridge.copies.mockResolvedValue({ own: null, sessions: {} })
      await store().refreshCopies('a')
      expect(view?.copies).not.toBe(before)
      expect(view?.copies.sessions).toEqual({})
    })

    it('asks again when another project comes to the front', async () => {
      store()
      await settle()
      bridge.copies.mockClear()

      useProjectsStore().activate('b')
      await settle()

      expect(bridge.copies).toHaveBeenCalledWith('b')
    })

    it('opens the copy of a session as a project, and shows it', async () => {
      const id = await openInCopy()
      const project = { id: 'c', root: inCopy.folder, name: 'charts' }
      bridge.openCopy.mockResolvedValueOnce({ status: 'opened', project })

      await store().openCopy('a', id)

      expect(bridge.openCopy).toHaveBeenCalledExactlyOnceWith(id)
      expect(useProjectsStore().activeId).toBe('c')
      expect(useProjectsStore().find('c')).toEqual(project)
    })

    it('says why a copy cannot be opened', async () => {
      const id = await openInCopy()

      await store().openCopy('a', id)

      expect(store().stateOf('a')?.error).toBe('weg')
      expect(useProjectsStore().activeId).toBe('a')
    })

    describe('merging the branch of the copy back (IDE-194)', () => {
      /** A session in a copy whose branch can be merged. */
      async function openReady(): Promise<string> {
        const id = await openInCopy()
        bridge.copies.mockResolvedValue({ own: null, sessions: { [id]: readyToMerge } })
        await store().refreshCopies('a')
        return id
      }

      it('asks for the merge by the name of the copy, says it is done, and asks for the copies again', async () => {
        const id = await openReady()
        mergeCopy.mockResolvedValueOnce({ status: 'merged', branch: 'claude/charts', target: 'main' })
        bridge.copies.mockResolvedValue({ own: null, sessions: { [id]: inCopy } })
        bridge.copies.mockClear()

        await store().mergeCopy('a', id)

        expect(mergeCopy).toHaveBeenCalledExactlyOnceWith('a', 'charts')
        expect(german('de', store().stateOf('a')?.copyNotice ?? '')).toBe(
          'Der Zweig claude/charts ist in main gemergt.',
        )
        expect(store().stateOf('a')?.error).toBeNull()
        expect(bridge.copies).toHaveBeenCalledWith('a')
        expect(store().stateOf('a')?.copies.sessions[id]?.merge).toEqual({ state: 'none' })
      })

      it('points to the change list where the merge stopped with conflicts', async () => {
        const id = await openReady()
        mergeCopy.mockResolvedValueOnce({ status: 'conflict', branch: 'claude/charts', target: 'main' })

        await store().mergeCopy('a', id)

        expect(german('de', store().stateOf('a')?.copyNotice ?? '')).toContain('Änderungsliste')
        expect(store().stateOf('a')?.error).toBeNull()
      })

      it('shows why nothing was merged, and what a failed call is', async () => {
        const id = await openReady()
        mergeCopy.mockResolvedValueOnce({ status: 'refused', message: 'Nicht auf main.' })
        await store().mergeCopy('a', id)
        expect(store().stateOf('a')?.error).toBe('Nicht auf main.')
        expect(store().stateOf('a')?.copyNotice).toBeNull()

        mergeCopy.mockRejectedValueOnce(new Error('boom'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await store().mergeCopy('a', id)
        expect(german('de', store().stateOf('a')?.error ?? '')).toContain('mergen')
      })

      it('asks for nothing unless the branch can be merged now, and not twice at once', async () => {
        const id = await openInCopy()
        await store().mergeCopy('a', id)
        expect(mergeCopy).not.toHaveBeenCalled()

        bridge.copies.mockResolvedValue({ own: null, sessions: { [id]: readyToMerge } })
        await store().refreshCopies('a')
        mergeCopy.mockImplementation(
          () => new Promise(() => {}),
        )
        void store().mergeCopy('a', id)
        void store().mergeCopy('a', id)
        await settle()

        expect(mergeCopy).toHaveBeenCalledOnce()
      })
    })

    it('keeps what the main process says about the copy of a closed session', () => {
      store()

      notify({ projectId: 'a', message: 'Die Kopie bleibt.' })

      expect(store().stateOf('a')?.copyNotice).toBe('Die Kopie bleibt.')
      expect(store().stateOf('b')?.copyNotice).toBeNull()
    })

    // IDE-195: the page takes it away through the store, not by writing into its state.
    it('takes the note away on request, for that project only', () => {
      store()
      notify({ projectId: 'a', message: 'Die Kopie bleibt.' })
      notify({ projectId: 'b', message: 'Die andere bleibt.' })

      store().dismissCopyNotice('a')

      expect(store().stateOf('a')?.copyNotice).toBeNull()
      expect(store().stateOf('b')?.copyNotice).toBe('Die andere bleibt.')
    })
  })

  it('says that a session could not be set up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    bridge.create.mockRejectedValueOnce(new Error('no'))

    await store().createSession('a')

    const view = store().stateOf('a')
    expect(view).toMatchObject({ creating: false })
    expect(view?.error && german('de', view.error)).toBe(
      'Die Claude-Sitzung konnte nicht angelegt werden.',
    )
    await open()
    expect(store().stateOf('a')?.error).toBeNull()
  })

  const change = (
    sessionId: string,
    projectId: string,
    phase: ClaudeStatus['phase'],
  ): ClaudeStatusChange => ({
    sessionId,
    projectId,
    previous: { phase: 'starting', waitingReason: null, errorType: null },
    current: { phase, waitingReason: null, errorType: null },
  })

  it('reads the status of a session from its own terminal', async () => {
    const one = await open('Sitzung 1')
    const two = await open('Sitzung 2')
    const { terminal, osc } = parserOf()

    display(1).options.extend?.({ terminal, send: () => {} })
    void osc(7501, 'state=working')

    expect(bridge.reportProgramStatus).toHaveBeenCalledExactlyOnceWith(two, 'state=working')
    expect(one).not.toBe(two)
  })

  it('mirrors the status that the main process tells, also behind other projects', async () => {
    const one = await open('Sitzung 1')
    const two = await open('Sitzung 2')
    const other = await open('Sitzung 1', 'b')
    useProjectsStore().activate('b')
    expect(tabs().map((tab) => tab.activity?.phase)).toEqual(['starting', 'starting'])

    tell(change(one, 'a', 'waiting'))
    tell(change(other, 'b', 'done'))

    expect(tabs().map((tab) => tab.activity?.phase)).toEqual(['waiting', 'starting'])
    expect(tabs('b').map((tab) => tab.activity?.phase)).toEqual(['done'])
    expect(store().stateOf('a')?.activeId).toBe(two)
  })

  it('ignores the status of a session or a project that it does not have', async () => {
    const one = await open()
    await useProjectsStore().close('b')

    tell(change('unknown', 'a', 'working'))
    tell(change(one, 'b', 'working'))
    tell(change(one, 'gone', 'working'))

    expect(tabs().map((tab) => tab.activity?.phase)).toEqual(['starting'])
  })

  it('keeps a session whose claude has ended, with how it ended', async () => {
    await open()

    exit({ id: tabs()[0]?.terminalId ?? '', exitCode: 3, signal: null })

    expect(tabs()).toMatchObject([{ status: 'exited', exitCode: 3, signal: null }])
    expect(display().disposed).toBe(false)
  })

  it('keeps the signal that ended claude', async () => {
    await open()

    exit({ id: tabs()[0]?.terminalId ?? '', exitCode: 0, signal: 9 })

    expect(tabs()).toMatchObject([{ status: 'exited', exitCode: 0, signal: 9 }])
  })

  it('keeps a session whose claude could not be started', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const asked = store().createSession('a')
    created[0]?.(session('Sitzung 1'))
    await asked

    failed(new Error('no'))
    await settle()

    expect(tabs()).toMatchObject([{ status: 'failed' }])
  })

  describe('a session that has ended in this run (IDE-191)', () => {
    it('says that it has ended, so that it can be continued, begun anew or closed', async () => {
      await open()

      exit({ id: tabs()[0]?.terminalId ?? '', exitCode: 0, signal: null })
      await settle()

      expect(tabs()).toMatchObject([{ problem: { kind: 'ended' } }])
    })

    it('says what the main process knows, if it knows more than that it ended', async () => {
      bridge.problem.mockResolvedValueOnce({ kind: 'not-resumed' })
      await open()

      exit({ id: tabs()[0]?.terminalId ?? '', exitCode: 1, signal: null })
      await settle()

      expect(tabs()).toMatchObject([{ problem: { kind: 'not-resumed' } }])
    })

    it('offers the same for a claude that could not be started', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const asked = store().createSession('a')
      created[0]?.(session('Sitzung 1'))
      await asked

      failed(new Error('no'))
      await settle()

      expect(tabs()).toMatchObject([{ status: 'failed', problem: { kind: 'not-started' } }])
    })

    it('continues the conversation in a new terminal, and only when asked', async () => {
      const id = await open()
      const before = tabs()[0]?.terminalId
      exit({ id: before ?? '', exitCode: 0, signal: null })
      await settle()
      expect(bridge.restart).not.toHaveBeenCalled()

      await store().restart('a', id, 'resume')

      expect(bridge.restart).toHaveBeenCalledExactlyOnceWith(id, 'resume')
      expect(tabs()).toMatchObject([{ status: 'starting', problem: null }])
      expect(tabs()[0]?.terminalId).not.toBe(before)
    })
  })

  describe('a finished or failed session that the user has not looked at (IDE-191)', () => {
    const unseen = () => tabs().map((tab) => tab.unseen)

    it('is marked while it is in a project that is not in front', async () => {
      const other = await open('Sitzung 1', 'b')
      useProjectsStore().activate('a')

      tell(change(other, 'b', 'done'))

      expect(tabs('b')).toMatchObject([{ unseen: true }])
    })

    it('is not marked in the project in front, where its tab shows how it is', async () => {
      const one = await open('Sitzung 1')
      await open('Sitzung 2')
      useProjectsStore().activate('a')

      tell(change(one, 'a', 'error'))

      expect(unseen()).toEqual([false, false])
    })

    it('is not marked for the other phases', async () => {
      const other = await open('Sitzung 1', 'b')
      useProjectsStore().activate('a')

      tell(change(other, 'b', 'waiting'))

      expect(tabs('b')).toMatchObject([{ unseen: false }])
    })

    it('is looked at once the user goes to its project', async () => {
      const other = await open('Sitzung 1', 'b')
      useProjectsStore().activate('a')
      tell(change(other, 'b', 'done'))

      useProjectsStore().activate('b')
      await settle()

      expect(tabs('b')).toMatchObject([{ unseen: false }])
    })

    it('stays marked while the user is in another project', async () => {
      const one = await open('Sitzung 1')
      useProjectsStore().activate('b')
      tell(change(one, 'a', 'done'))
      await settle()

      expect(unseen()).toEqual([true])
    })

    it('is not marked any more once claude goes on', async () => {
      const other = await open('Sitzung 1', 'b')
      useProjectsStore().activate('a')
      tell(change(other, 'b', 'error'))

      tell(change(other, 'b', 'working'))

      expect(tabs('b')).toMatchObject([{ unseen: false }])
    })
  })

  it('takes the name that the main process keeps', async () => {
    const id = await open()

    await store().rename('a', id, '  Diagramme ')

    expect(bridge.rename).toHaveBeenCalledExactlyOnceWith(id, '  Diagramme ')
    expect(titles()).toEqual(['Diagramme'])
  })

  it('keeps the name if renaming fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await open()
    bridge.rename.mockRejectedValueOnce(new Error('no'))

    await store().rename('a', id, 'x')

    expect(titles()).toEqual(['Sitzung 1'])
  })

  it('closes a session through the main process, which may ask, and keeps it if told', async () => {
    const id = await open()
    bridge.close.mockResolvedValueOnce(false)

    await expect(store().close('a', id)).resolves.toBe(false)

    expect(titles()).toEqual(['Sitzung 1'])
    expect(display().disposed).toBe(false)

    await expect(store().close('a', id)).resolves.toBe(true)
    expect(bridge.close).toHaveBeenLastCalledWith(id)
    expect(titles()).toEqual([])
    expect(display().disposed).toBe(true)
    expect(store().stateOf('a')?.activeId).toBeNull()
  })

  // IDE-150: the rejection used to reach nobody; the tab stayed and the user heard nothing.
  it('keeps the session and says so if closing it fails, and forgets that with the next try', async () => {
    const id = await open()
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    bridge.close.mockRejectedValueOnce(new Error('main is gone'))

    await expect(store().close('a', id)).resolves.toBe(false)

    expect(titles()).toEqual(['Sitzung 1'])
    const shown = store().stateOf('a')?.error
    expect(shown && german('de', shown)).toBe('Die Claude-Sitzung konnte nicht geschlossen werden.')
    expect(reported).toHaveBeenCalled()
    await expect(store().close('a', id)).resolves.toBe(true)
    expect(store().stateOf('a')?.error).toBeNull()
    reported.mockRestore()
  })

  it('asks once, however often closing is asked for meanwhile', async () => {
    const id = await open()

    await Promise.all([store().close('a', id), store().close('a', id)])

    expect(bridge.close).toHaveBeenCalledOnce()
  })

  it('shows the right neighbour of a closed session, after the last one the left', async () => {
    const one = await open('1')
    const two = await open('2')
    const three = await open('3')
    store().activate('a', two)

    await store().close('a', two)
    expect(store().stateOf('a')?.activeId).toBe(three)
    await store().close('a', three)
    expect(store().stateOf('a')?.activeId).toBe(one)
  })

  it('asks nothing itself about a closing project: the one question is the closing store’s', async () => {
    await open()

    await expect(useProjectsStore().close('a')).resolves.toBe(true)

    // Jobs, Claude sessions and unsaved text are asked about together, by the main process.
    expect(terminal.confirmCloseProject).not.toHaveBeenCalled()
    expect(bridge.close).not.toHaveBeenCalled()
    expect(display().disposed).toBe(true)
    expect(projectCalls).toEqual(['a'])
    expect(store().stateOf('a')).toBeUndefined()
  })

  it('starts nothing for a project that closed while its session was set up', async () => {
    const asked = store().createSession('a')
    await useProjectsStore().close('a')

    created[0]?.(session('Sitzung 1'))
    await asked

    expect(bridge.start).not.toHaveBeenCalled()
    expect(displays).toEqual([])
  })
})
