// The macOS notification of a session that waits where the user does not see it. No notification
// is shown here: notifications, window and bridge are fakes.
import type { BrowserWindow } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  notificationFactory,
  registerSessionNotifications,
  type NotificationContent,
  type SessionNotification,
} from '../../src/main/claude/notifications'
import { registerClaudeHandlers } from '../../src/main/claude/service'
import { parseProgramStatus } from '../../src/main/claude/status/program-status'
import { createStatusStore, type ClaudeStatusStore } from '../../src/main/claude/status/store'
import type { MainContext } from '../../src/main/domain'
import type { Guard, IpcRegistrar } from '../../src/main/ipc/handle'
import { useClaudeStore } from '../../src/renderer/src/stores/claude'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import {
  claudeChannels,
  type ClaudeApi,
  type ClaudeSessionLocation,
  type CreatedClaudeSession,
} from '../../src/shared/claude'
import { writeFakeClaude } from './fake-claude'

// xterm.js needs a real page. The end-to-end tests cover the real display.
vi.mock('../../src/renderer/src/terminal/xterm-display', () => ({
  createTerminalDisplay: () => ({
    size: { cols: 80, rows: 24 },
    receive: () => {},
    notice: () => {},
    setTitle: () => {},
    dispose: () => {},
  }),
}))

describe('the notification for a waiting session', () => {
  interface Fake {
    content: NotificationContent
    shown: number
    closed: number
    emit(event: string, ...args: unknown[]): void
    notification: SessionNotification
  }

  function fakeNotification(content: NotificationContent): Fake {
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const fake: Fake = {
      content,
      shown: 0,
      closed: 0,
      emit: (event, ...args) => listeners.get(event)?.(...args),
      notification: {
        on: (event: string, listener: (...args: unknown[]) => void) => {
          listeners.set(event, listener)
          return fake.notification
        },
        show: () => void fake.shown++,
        close: () => void fake.closed++,
      } as unknown as SessionNotification,
    }
    return fake
  }

  let status: ClaudeStatusStore
  let made: Fake[]
  let titles: Map<string, string>
  let openProjects: { id: string; name: string; root: string }[]
  let front: { guards: Guard<unknown>[]; run: (projectId: unknown) => void } | undefined
  let channels: string[]
  let sent: [string, unknown][]
  let calls: string[]
  let focused: boolean
  let minimized: boolean
  let hasWindow: boolean
  let notifications: { dispose(): void }

  const window = {
    isFocused: () => focused,
    isMinimized: () => minimized,
    restore: () => void calls.push('restore'),
    show: () => void calls.push('show'),
    focus: () => void calls.push('focus'),
  } as unknown as BrowserWindow

  beforeEach(() => {
    status = createStatusStore()
    made = []
    titles = new Map()
    openProjects = [
      { id: 'weather-id', name: 'weather', root: '/dev/weather' },
      { id: 'cash-id', name: 'cash', root: '/dev/cash' },
    ]
    front = undefined
    channels = []
    sent = []
    calls = []
    focused = false
    minimized = false
    hasWindow = true
    notifications = register((content) => {
      const fake = fakeNotification(content)
      made.push(fake)
      return fake.notification
    })
  })

  function register(
    create: (content: NotificationContent) => SessionNotification | null,
  ): { dispose(): void } {
    return registerSessionNotifications(
      {
        ipc: {
          on: (channel: string, guards: Guard<unknown>[], run: (id: unknown) => void) => {
            channels.push(channel)
            front = { guards, run }
          },
          handle: (channel: string) => void channels.push(channel),
        } as unknown as IpcRegistrar,
        send: (channel, payload) => void sent.push([channel, payload]),
        projects: { list: () => openProjects } as unknown as MainContext['projects'],
        window: () => (hasWindow ? window : null),
      },
      {
        status,
        titleOf: (id) => titles.get(id),
        create,
        activateApp: () => void calls.push('activate app'),
      },
    )
  }

  function session(id: string, title = 'Sitzung 1', projectId = 'weather-id'): string {
    titles.set(id, title)
    status.add(id, projectId)
    return id
  }

  /** What claude reports to the terminal of a session. */
  function reports(id: string, data: string): void {
    const report = parseProgramStatus(data)
    if (!report) throw new Error(`no report: ${data}`)
    status.signal(id, { source: 'programStatus', report })
  }
  const waits = (id: string, kind = 'permission'): void => reports(id, `state=blocked:kind=${kind}`)
  const works = (id: string): void => reports(id, 'state=working')

  /** The UI says which project is in front. */
  function inFront(projectId: string | null): void {
    expect(front, 'the channel for the project in front').toBeDefined()
    expect(front?.guards.every((guard) => guard(projectId))).toBe(true)
    front?.run(projectId)
  }

  const states = (): [number, number][] => made.map(({ shown, closed }) => [shown, closed])

  it('takes one message from the UI: which project is in front, or none', () => {
    expect(channels).toEqual([claudeChannels.reportFrontProject])
    const accepts = (...args: unknown[]): boolean =>
      front !== undefined &&
      front.guards.length === args.length &&
      front.guards.every((guard, index) => guard(args[index]))
    expect(accepts('0123456789abcdef')).toBe(true)
    expect(accepts(null)).toBe(true)
    expect(accepts(undefined)).toBe(false)
    expect(accepts(7)).toBe(false)
    expect(accepts('x'.repeat(101))).toBe(false)
    expect(accepts('a', 'b')).toBe(false)
  })

  it('appears when a session starts to wait, and names it and its project', () => {
    const id = session('one', 'Diagramme')

    waits(id)

    expect(made.map(({ content }) => content)).toEqual([
      { title: 'Diagramme · weather', body: 'Claude wartet auf dich (Erlaubnis)' },
    ])
    expect(states()).toEqual([[1, 0]])
  })

  it.each([
    ['kind=question', 'Rückfrage'],
    ['kind=auth', 'Anmeldung'],
    ['kind=permission', 'Erlaubnis'],
  ])('says for %s what is waited for', (kind, word) => {
    reports(session('one'), `state=blocked:${kind}`)

    expect(made.map(({ content }) => content.body)).toEqual([`Claude wartet auf dich (${word})`])
  })

  it('names a plan that waits for approval', () => {
    const id = session('one')

    status.signal(id, {
      source: 'hook',
      event: { hook_event_name: 'PermissionRequest', session_id: id, tool_name: 'ExitPlanMode' },
    })

    expect(made.map(({ content }) => content.body)).toEqual([
      'Claude wartet auf dich (Plan prüfen)',
    ])
  })

  it('does not appear for a session that works or ends', () => {
    const id = session('one')

    works(id)
    status.signal(id, { source: 'exit' })

    expect(made).toEqual([])
  })

  describe('for a session that finishes or fails where the user does not see it (IDE-191)', () => {
    it('appears, and says which of the two it was', () => {
      reports(session('one', 'Diagramme'), 'state=done')
      reports(session('two', 'Tests', 'cash-id'), 'state=error')

      expect(made.map(({ content }) => content)).toEqual([
        { title: 'Diagramme · weather', body: 'Claude ist fertig' },
        { title: 'Tests · cash', body: 'Claude meldet einen Fehler' },
      ])
    })

    it('stays away while the user sees the session, as for a wait', () => {
      focused = true
      inFront('weather-id')

      reports(session('seen'), 'state=done')
      reports(session('behind', 'Sitzung 2', 'cash-id'), 'state=done')

      expect(made.map(({ content }) => content.title)).toEqual(['Sitzung 2 · cash'])
    })

    it('is taken back once the session goes on', () => {
      const id = session('one')
      reports(id, 'state=done')

      works(id)

      expect(states()).toEqual([[1, 1]])
    })

    it('leads to its session when clicked', () => {
      reports(session('one'), 'state=done')

      made[0]?.emit('click')

      expect(sent).toEqual([
        [claudeChannels.revealRequested, { sessionId: 'one', projectId: 'weather-id' }],
      ])
    })
  })

  it('stays away only while the user sees the project: in front, with the app focused', () => {
    focused = true
    inFront('weather-id')

    waits(session('seen'))
    expect(made).toEqual([])

    waits(session('behind', 'Sitzung 1', 'cash-id'))
    expect(made.map(({ content }) => content.title)).toEqual(['Sitzung 1 · cash'])

    focused = false
    waits(session('app behind', 'Sitzung 2'))
    expect(made.map(({ content }) => content.title)).toEqual([
      'Sitzung 1 · cash',
      'Sitzung 2 · weather',
    ])
  })

  it('appears while no project is in front, and before the UI has named one', () => {
    focused = true

    waits(session('one'))
    inFront('weather-id')
    inFront(null)
    waits(session('two', 'Sitzung 2'))

    expect(states()).toEqual([
      [1, 0],
      [1, 0],
    ])
  })

  it('does not appear later for a wait that the user has seen begin', () => {
    focused = true
    inFront('weather-id')
    const id = session('one')

    waits(id)
    inFront('cash-id')
    waits(id, 'question')

    expect(made).toEqual([])
  })

  it('treats another reason as the same wait', () => {
    const id = session('one')

    waits(id)
    waits(id, 'question')

    expect(states()).toEqual([[1, 0]])
  })

  it('is taken back once the session goes on, and appears again for the next wait', () => {
    const id = session('one')
    waits(id)

    works(id)

    expect(states()).toEqual([[1, 1]])
    waits(id, 'question')
    expect(states()).toEqual([
      [1, 1],
      [1, 0],
    ])
  })

  it.each([
    ['claude ends', (id: string) => status.signal(id, { source: 'exit' })],
    ['its tab closes', (id: string) => status.remove(id)],
    ['its project closes', () => status.removeProject('weather-id')],
    ['the page is loaded anew', () => status.clear()],
  ])('is taken back when %s', (_label, end) => {
    const id = session('one')
    waits(id)

    end(id)

    expect(states()).toEqual([[1, 1]])
  })

  it('takes back only the one of the session that goes on', () => {
    const one = session('one')
    const two = session('two', 'Sitzung 2')
    waits(one)
    waits(two)

    works(two)

    expect(states()).toEqual([
      [1, 0],
      [1, 1],
    ])
  })

  it('is left alone once the user has dismissed it', () => {
    const id = session('one')
    waits(id)

    made[0]?.emit('close', {})
    works(id)

    expect(states()).toEqual([[1, 0]])
  })

  it('says in the log why macOS did not show it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = session('one')
    waits(id)

    made[0]?.emit('failed', {}, 'Notifications are not allowed for this application')
    works(id)

    expect(error).toHaveBeenCalledExactlyOnceWith(
      'macOS did not show a notification: Notifications are not allowed for this application',
    )
    expect(states()).toEqual([[1, 0]])
    error.mockRestore()
  })

  it('leads to its session when clicked: window to the front, then the UI', () => {
    const id = session('one', 'Sitzung 1', 'cash-id')
    waits(id)

    made[0]?.emit('click', {})

    expect(calls).toEqual(['show', 'focus', 'activate app'])
    expect(sent).toEqual([
      [claudeChannels.revealRequested, { sessionId: id, projectId: 'cash-id' }],
    ])
  })

  it('brings a minimized window back first', () => {
    waits(session('one'))
    minimized = true

    made[0]?.emit('click', {})

    expect(calls).toEqual(['restore', 'show', 'focus', 'activate app'])
  })

  it('only brings the window if the session is gone by the time of the click', () => {
    const id = session('one')
    waits(id)
    status.remove(id)

    made[0]?.emit('click', {})

    expect(calls).toEqual(['show', 'focus', 'activate app'])
    expect(sent).toEqual([])
  })

  it('does nothing on a click, and appears no more, without a window', () => {
    waits(session('one'))
    hasWindow = false

    made[0]?.emit('click', {})
    waits(session('two', 'Sitzung 2'))

    expect(calls).toEqual([])
    expect(sent).toEqual([])
    expect(made).toHaveLength(1)
  })

  it('does not appear for a session without a name, or a project that is not open', () => {
    status.add('nameless', 'weather-id')
    waits('nameless')
    waits(session('stray', 'Sitzung 1', 'gone-id'))

    expect(made).toEqual([])
  })

  it('takes all back on dispose, and shows none after it', () => {
    waits(session('one'))
    waits(session('two', 'Sitzung 2'))

    notifications.dispose()
    waits(session('three', 'Sitzung 3'))
    notifications.dispose()

    expect(states()).toEqual([
      [1, 1],
      [1, 1],
    ])
  })

  it('goes without one where there is nothing to show it with', () => {
    notifications.dispose()
    register(() => null)
    // The status store catches what a listener throws, and logs it.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = session('one')

    waits(id)
    works(id)

    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('is kept while it can be clicked: Electron keeps no reference of its own', async () => {
    setFlagsFromString('--expose-gc')
    const collect = runInNewContext('gc') as () => void
    // Weak references live at least until the current job is done.
    const collected = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve))
      collect()
    }
    notifications.dispose()
    let weak: WeakRef<object> | undefined
    register(() => {
      // Keeps no listener: the test itself must hold nothing that leads to the notification.
      const notification = {
        on: () => notification,
        show() {},
        close() {},
      }
      weak = new WeakRef(notification)
      return notification as unknown as SessionNotification
    })
    const id = session('one')
    waits(id)

    await collected()
    expect(weak?.deref(), 'held while the session waits').toBeDefined()

    works(id)
    await collected()
    expect(weak?.deref(), 'let go once it is outdated').toBeUndefined()
  })
})

describe('where notifications come from', () => {
  const content = { title: 'a', body: 'b' }
  const made = {} as SessionNotification

  afterEach(() => {
    globalThis.testNotification = undefined
  })

  it('is macOS in the app that the user runs, whatever a test may have left', () => {
    const native = vi.fn(() => made)
    globalThis.testNotification = () => null

    expect(notificationFactory(false, native)(content)).toBe(made)
    expect(native).toHaveBeenCalledExactlyOnceWith(content)
  })

  it('is never macOS in a hidden test run', () => {
    const native = vi.fn(() => made)
    const create = notificationFactory(true, native)

    expect(create(content)).toBeNull()

    // A test puts its stand-in in place once the app runs.
    const stub = vi.fn(() => made)
    globalThis.testNotification = stub
    expect(create(content)).toBe(made)
    expect(stub).toHaveBeenCalledExactlyOnceWith(content)
    expect(native).not.toHaveBeenCalled()
  })
})

describe('the name of a session', () => {
  it('can be asked for in the main process, as the user has last given it', async () => {
    const run = new Map<string, (...args: unknown[]) => unknown>()
    let path = ''
    const service = registerClaudeHandlers(
      {
        ipc: {
          handle: (channel: string, _guards: unknown, handler: never) => run.set(channel, handler),
          on: () => {},
        } as unknown as IpcRegistrar,
        send: () => {},
        projects: {
          list: () => [{ id: 'weather-id', name: 'weather', root: '/dev/weather' }],
          onDidClose: () => () => {},
        } as unknown as MainContext['projects'],
      },
      {
        terminals: { start: vi.fn(), close: vi.fn(async () => true) },
        keep: () => () => {},
        environment: async () => ({
          env: { PATH: path },
          shell: '/bin/zsh',
          source: 'login-shell',
          failure: null,
        }),
        refreshEnvironment: vi.fn(),
        hooks: { open: vi.fn(), dispose: () => {} },
        removal: { confirm: vi.fn(), trash: vi.fn() },
      },
    )
    // No claude is needed to set up a record: the PATH has a program of that name.
    const bin = mkdtempSync(join(tmpdir(), 'endurance-notify-'))
    writeFakeClaude(bin)
    path = bin
    try {
      const created = (await run.get(claudeChannels.create)?.('weather-id')) as CreatedClaudeSession
      if (created.status !== 'created') throw new Error('not created')
      const { id } = created.session
      expect(service.titleOf(id)).toBe('Sitzung 1')

      run.get(claudeChannels.rename)?.(id, 'Diagramme')
      expect(service.titleOf(id)).toBe('Diagramme')

      await run.get(claudeChannels.close)?.(id)
      expect(service.titleOf(id)).toBeUndefined()
    } finally {
      rmSync(bin, { recursive: true, force: true })
    }
  })
})

describe('the project in front, and the way into a session', () => {
  let bridge: Pick<ClaudeApi, 'create' | 'reportFrontProject'> & Partial<ClaudeApi>
  let reported: (string | null)[]
  let reveal: (session: ClaudeSessionLocation) => void
  let next: number
  const projects = ['a', 'b'].map((id) => ({ id, root: `/dev/${id}`, name: id }))

  beforeEach(() => {
    reported = []
    reveal = () => {}
    next = 0
    setActivePinia(createPinia())
    bridge = {
      create: async () => {
        next++
        return {
          status: 'created',
          session: { id: `session-${next}`, title: `Sitzung ${next}` },
        }
      },
      start: async () => ({ title: 'Claude' }),
      close: async () => true,
      reportProgramStatus: () => {},
      onStatusChanged: () => () => {},
      list: async () => ({ sessions: [], activeId: null }),
      activate: () => {},
      problem: async () => null,
      restart: async () => {},
      reportFrontProject: (projectId) => void reported.push(projectId),
      onRevealRequested: (listener) => {
        reveal = listener
        return () => {}
      },
      createInCopy: async () => ({ status: 'not-installed' }),
      copies: async () => ({ own: null, sessions: {} }),
      openCopy: async () => ({ status: 'failed', message: '' }),
      onCopyNotice: () => () => {},
    }
    vi.stubGlobal('window', {
      endurance: {
        claude: bridge,
        terminal: {
          confirmCloseProject: async () => true,
          write: () => {},
          resize: () => {},
          acknowledge: () => {},
          onData: () => () => {},
          onExit: () => () => {},
        },
        projects: { close: async () => {} },
      },
    })
    useProjectsStore().show(projects)
  })
  afterEach(() => vi.unstubAllGlobals())

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

  it('tells the main process which project is in front, from the start on', async () => {
    useClaudeStore()
    await settle()
    expect(reported).toEqual(['a'])

    useProjectsStore().activate('b')
    await settle()
    await useProjectsStore().close('b')
    await settle()
    await useProjectsStore().close('a')
    await settle()

    expect(reported).toEqual(['a', 'b', 'a', null])
  })

  it('brings the project and the session of a clicked notification to the front', async () => {
    const claude = useClaudeStore()
    await claude.createSession('a')
    await claude.createSession('a')
    useProjectsStore().activate('b')
    const before = claude.stateOf('a')?.focusRequests ?? 0

    reveal({ projectId: 'a', sessionId: 'session-1' })

    expect(useProjectsStore().activeId).toBe('a')
    expect(claude.stateOf('a')).toMatchObject({
      activeId: 'session-1',
      focusRequests: before + 1,
    })
  })

  it('leaves everything as it is for a session or a project that has gone', async () => {
    const claude = useClaudeStore()
    await claude.createSession('a')
    await claude.createSession('b')
    useProjectsStore().activate('b')
    await claude.close('a', 'session-1')

    reveal({ projectId: 'a', sessionId: 'session-1' })

    expect(useProjectsStore().activeId).toBe('b')

    useProjectsStore().activate('a')
    await useProjectsStore().close('b')
    reveal({ projectId: 'b', sessionId: 'session-2' })

    expect(useProjectsStore().activeId).toBe('a')
  })
})
