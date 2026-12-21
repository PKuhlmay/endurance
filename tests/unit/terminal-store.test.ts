import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  terminalTitleLimit,
  type TerminalApi,
  type TerminalData,
  type TerminalExit,
} from '../../src/shared/terminal'
import { closeFocusedTab, closeTabEvent } from '../../src/renderer/src/close-tab'
import { useLayoutStore } from '../../src/renderer/src/stores/layout'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import { useTerminalStore } from '../../src/renderer/src/stores/terminal'
import type {
  TerminalDisplay,
  TerminalDisplayOptions,
} from '../../src/renderer/src/terminal/display'
import { wordJump } from '../../src/renderer/src/terminal/keys'

const displays = vi.hoisted(() => [] as unknown[])

interface FakeDisplay extends TerminalDisplay {
  options: TerminalDisplayOptions
  received: string[]
  notices: string[]
  /** What the terminal has not taken in yet. */
  pending: (() => void)[]
  disposed: boolean
  /** What the input carries in its name (IDE-166). */
  title: string
}

// xterm.js needs a real page. The end-to-end tests cover the real display.
vi.mock('../../src/renderer/src/terminal/xterm-display', () => ({
  createTerminalDisplay(options: TerminalDisplayOptions) {
    const display = {
      options,
      size: { cols: 80, rows: 24 },
      received: [] as string[],
      notices: [] as string[],
      pending: [] as (() => void)[],
      disposed: false,
      title: '',
      setTitle(title: string) {
        display.title = title
      },
      receive(data: string, processed: () => void) {
        display.received.push(data)
        display.pending.push(processed)
      },
      notice: (text: string) => void display.notices.push(text),
      dispose: () => {
        display.disposed = true
      },
    }
    displays.push(display)
    return display
  },
}))

const modifiers = { altKey: false, metaKey: false, ctrlKey: false, shiftKey: false }

describe('word jump keys', () => {
  it('sends what shells and claude understand for ⌥← and ⌥→', () => {
    expect(wordJump({ ...modifiers, altKey: true, key: 'ArrowLeft' })).toBe('\x1bb')
    expect(wordJump({ ...modifiers, altKey: true, key: 'ArrowRight' })).toBe('\x1bf')
  })

  it.each([
    ['without ⌥', { key: 'ArrowLeft' }],
    ['⌥ with another key', { key: 'l', altKey: true }],
    ['⌥↑', { key: 'ArrowUp', altKey: true }],
    ['⌥⌘←', { key: 'ArrowLeft', altKey: true, metaKey: true }],
    ['⌃⌥←', { key: 'ArrowLeft', altKey: true, ctrlKey: true }],
    ['⌥⇧←', { key: 'ArrowLeft', altKey: true, shiftKey: true }],
  ])('leaves %s to the terminal', (_label, event) => {
    expect(wordJump({ ...modifiers, ...event })).toBeNull()
  })
})

describe('⌘W for the tab with the focus', () => {
  afterEach(() => vi.unstubAllGlobals())

  function focus(listener: (event: Event) => void) {
    const element = new EventTarget()
    element.addEventListener(closeTabEvent, listener)
    vi.stubGlobal('document', { activeElement: element })
  }

  it('is taken by whoever cancels the event', () => {
    const seen: Event[] = []
    focus((event) => {
      seen.push(event)
      event.preventDefault()
    })

    expect(closeFocusedTab()).toBe(true)
    expect(seen.map((event) => event.bubbles)).toEqual([true])
  })

  it('is left over if nobody does, or nothing has the focus', () => {
    focus(() => {})
    expect(closeFocusedTab()).toBe(false)
    vi.stubGlobal('document', { activeElement: null })
    expect(closeFocusedTab()).toBe(false)
  })
})

describe('terminal store', () => {
  let bridge: { [Key in keyof TerminalApi]: ReturnType<typeof vi.fn<TerminalApi[Key]>> }
  let output: (event: TerminalData) => void
  let exit: (event: TerminalExit) => void
  let started: (value: { title: string }) => void
  let failed: (cause: Error) => void
  const projects = ['a', 'b'].map((id) => ({ id, root: `/dev/${id}`, name: id }))

  beforeEach(() => {
    displays.length = 0
    output = exit = started = failed = () => {}
    setActivePinia(createPinia())
    bridge = {
      openShell: vi.fn<TerminalApi['openShell']>(
        () =>
          new Promise((resolve, reject) => {
            started = resolve
            failed = reject
          }),
      ),
      runScript: vi.fn<TerminalApi['runScript']>(
        () =>
          new Promise((resolve, reject) => {
            started = resolve
            failed = reject
          }),
      ),
      write: vi.fn<TerminalApi['write']>(),
      resize: vi.fn<TerminalApi['resize']>(),
      acknowledge: vi.fn<TerminalApi['acknowledge']>(),
      close: vi.fn<TerminalApi['close']>(async () => true),
      confirmCloseProject: vi.fn<TerminalApi['confirmCloseProject']>(async () => 'close'),
      openHtml: vi.fn<TerminalApi['openHtml']>(async () => ({ ok: true })),
      onData: vi.fn<TerminalApi['onData']>((listener) => {
        output = listener
        return () => {}
      }),
      onExit: vi.fn<TerminalApi['onExit']>((listener) => {
        exit = listener
        return () => {}
      }),
    }
    vi.stubGlobal('window', {
      endurance: { terminal: bridge, projects: { close: async () => {} } },
    })
    useProjectsStore().show(projects)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const store = () => useTerminalStore()
  const tabs = (project = 'a') => store().stateOf(project)?.tabs ?? []
  const titles = (project = 'a') => tabs(project).map((tab) => tab.title)
  const activeTitle = (project = 'a') =>
    tabs(project).find((tab) => tab.id === store().stateOf(project)?.activeId)?.title
  const display = (index = 0): FakeDisplay => {
    const found = displays[index]
    expect(found, `display ${index}`).toBeDefined()
    return found as FakeDisplay
  }
  const idOf = (index = 0, project = 'a'): string => tabs(project)[index]?.id ?? ''
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

  async function open(project = 'a'): Promise<string> {
    store().openShell(project)
    started({ title: 'zsh' })
    await settle()
    return tabs(project).at(-1)?.id ?? ''
  }

  it('opens a shell in a new active tab, under an id of its own', async () => {
    store().openShell('a')

    const id = idOf()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(bridge.openShell).toHaveBeenCalledExactlyOnceWith('a', id, { cols: 80, rows: 24 })
    expect(tabs()).toMatchObject([{ title: 'Shell', status: 'starting', exitCode: null }])
    expect(store().stateOf('a')?.activeId).toBe(id)
    expect(store().displayOf(id)).toBe(display())

    started({ title: 'zsh' })
    await settle()

    expect(tabs()).toMatchObject([{ title: 'zsh', status: 'running' }])
  })

  it('tells terminals with the same shell apart by a number, the lowest free one', async () => {
    await open()
    await open()
    await open()
    expect(titles()).toEqual(['zsh', 'zsh 2', 'zsh 3'])

    await store().close('a', idOf(1))
    await open()

    expect(titles()).toEqual(['zsh', 'zsh 3', 'zsh 2'])
    await open('b')
    expect(titles('b')).toEqual(['zsh'])
  })

  it('opens the first shell of a project once, and no new one after the last is closed', async () => {
    store().openFirstShell('a')
    store().openFirstShell('a')
    expect(bridge.openShell).toHaveBeenCalledOnce()
    started({ title: 'zsh' })
    await settle()

    await store().close('a', idOf())
    store().openFirstShell('a')

    expect(tabs()).toEqual([])
    expect(bridge.openShell).toHaveBeenCalledOnce()
  })

  it('starts no shell unasked in a folder that is not trusted, but one that the user asks for (IDE-130)', () => {
    useProjectsStore().show([{ id: 'a', root: '/dev/a', name: 'a', trusted: false }])

    store().openFirstShell('a')
    expect(bridge.openShell).not.toHaveBeenCalled()
    store().openShell('a')
    expect(bridge.openShell).toHaveBeenCalledOnce()
  })

  it('opens the first shell of a folder once it is trusted, as the pane asks again', () => {
    useProjectsStore().show([{ id: 'a', root: '/dev/a', name: 'a', trusted: false }])
    store().openFirstShell('a')

    useProjectsStore().show([{ id: 'a', root: '/dev/a', name: 'a', trusted: true }])
    store().openFirstShell('a')

    expect(bridge.openShell).toHaveBeenCalledOnce()
  })

  it('asks for the cursor when the user opens or chooses a terminal, not for the first', async () => {
    store().openFirstShell('a')
    expect(store().stateOf('a')?.focusRequests).toBe(0)
    store().openShell('a')
    expect(store().stateOf('a')?.focusRequests).toBe(1)

    store().activate('a', idOf(0))

    expect(store().stateOf('a')?.focusRequests).toBe(2)
    expect(store().stateOf('a')?.activeId).toBe(idOf(0))
    // Arrow keys on the tabs choose a terminal and leave the cursor on the tabs.
    store().activate('a', idOf(1), { focus: false })
    expect(store().stateOf('a')?.focusRequests).toBe(2)
    expect(store().stateOf('a')?.activeId).toBe(idOf(1))
  })

  it('gives output to its terminal and acknowledges it once taken in', async () => {
    const first = await open()
    const other = await open('b')

    output({ id: other, data: 'for b' })
    output({ id: first, data: 'hello' })
    output({ id: 'gone', data: 'nobody' })

    expect(display(0).received).toEqual(['hello'])
    expect(display(1).received).toEqual(['for b'])
    expect(bridge.acknowledge).not.toHaveBeenCalled()
    display(0).pending[0]?.()
    expect(bridge.acknowledge).toHaveBeenCalledExactlyOnceWith(first, 5)
  })

  it('holds input back until the program runs, then sends it and the size', async () => {
    store().openShell('a')
    const id = idOf()

    display().options.send('ec')
    display().options.send('ho')
    display().options.resize({ cols: 90, rows: 20 })
    expect(bridge.write).not.toHaveBeenCalled()
    expect(bridge.resize).not.toHaveBeenCalled()
    started({ title: 'zsh' })
    await settle()
    display().options.send('!')

    expect(bridge.write.mock.calls).toEqual([
      [id, 'ec'],
      [id, 'ho'],
      [id, '!'],
    ])
    // The size may have changed since the program was asked for.
    expect(bridge.resize.mock.calls).toEqual([[id, { cols: 80, rows: 24 }]])
  })

  it('sends the size of the pty at most every 100 ms while it keeps changing, and the last one in the end (IDE-183)', async () => {
    const id = await open()
    bridge.resize.mockClear()
    vi.useFakeTimers()
    try {
      // Dragging a separator: a new size every frame for a second.
      for (let frame = 0; frame < 60; frame++) {
        display().options.resize({ cols: 80 + frame, rows: 24 })
        await vi.advanceTimersByTimeAsync(16)
      }
      expect(bridge.resize.mock.calls.length).toBeLessThanOrEqual(11)
      expect(bridge.resize.mock.calls.length).toBeGreaterThan(5)

      await vi.advanceTimersByTimeAsync(200)
      expect(bridge.resize.mock.calls.at(-1)).toEqual([id, { cols: 139, rows: 24 }])
      const sent = bridge.resize.mock.calls.length
      await vi.advanceTimersByTimeAsync(1000)
      expect(bridge.resize.mock.calls.length, 'nothing more once it is sent').toBe(sent)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends a single change of size at once, not after a delay (IDE-183)', async () => {
    const id = await open()
    bridge.resize.mockClear()
    vi.useFakeTimers()
    try {
      await vi.advanceTimersByTimeAsync(500)
      display().options.resize({ cols: 100, rows: 30 })
      expect(bridge.resize).toHaveBeenCalledExactlyOnceWith(id, { cols: 100, rows: 30 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('answers a query at once if output arrives before the start is confirmed', () => {
    store().openShell('a')
    const id = idOf()

    output({ id, data: '\x1b]7501;?\x1b\\' })
    display().options.send('reply')

    expect(bridge.write.mock.calls).toEqual([[id, 'reply']])
    expect(bridge.resize).toHaveBeenCalledExactlyOnceWith(id, { cols: 80, rows: 24 })
  })

  it('shows that a program has ended, and keeps the tab until it is closed', async () => {
    const id = await open()

    exit({ id, exitCode: 3, signal: null })
    display().options.send('x')

    expect(tabs()).toMatchObject([{ status: 'exited', exitCode: 3 }])
    expect(display().notices).toEqual(['Prozess beendet (Code 3)'])
    expect(bridge.write).not.toHaveBeenCalled()
    await expect(store().close('a', id)).resolves.toBe(true)
    expect(tabs()).toEqual([])
    expect(display().disposed).toBe(true)
  })

  it('names the signal if one ended the program', async () => {
    const id = await open()

    exit({ id, exitCode: 0, signal: 9 })

    expect(display().notices).toEqual(['Prozess durch Signal 9 beendet'])
  })

  it('stays ended if the end arrives before the start is confirmed', async () => {
    store().openShell('a')

    exit({ id: idOf(), exitCode: 0, signal: null })
    started({ title: 'zsh' })
    await settle()

    expect(tabs()).toMatchObject([{ title: 'zsh', status: 'exited' }])
    expect(bridge.resize).not.toHaveBeenCalled()
  })

  it('shows that a shell could not be started', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    store().openShell('a')

    failed(new Error('posix_spawnp failed'))
    await settle()

    expect(tabs()).toMatchObject([{ status: 'failed' }])
    expect(display().notices).toEqual(['Das Programm konnte nicht gestartet werden.'])
  })

  it('says nothing about a start that failed because the tab was closed', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    store().openShell('a')
    await store().close('a', idOf())

    failed(new Error('closed before it started'))
    await settle()

    expect(display().notices).toEqual([])
    expect(reported).not.toHaveBeenCalled()
  })

  it('keeps the tab if the user does not want the job to end', async () => {
    const id = await open()
    bridge.close.mockResolvedValue(false)

    await expect(store().close('a', id)).resolves.toBe(false)

    expect(tabs()).toHaveLength(1)
    expect(display().disposed).toBe(false)
  })

  // IDE-150: the rejection used to reach nobody; the tab stayed and the user heard nothing.
  it('keeps the tab and says so if closing it fails, and forgets that with the next try', async () => {
    const id = await open()
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    bridge.close.mockRejectedValueOnce(new Error('main is gone'))

    await expect(store().close('a', id)).resolves.toBe(false)

    expect(tabs()).toHaveLength(1)
    expect(store().stateOf('a')?.error).toBe('Das Terminal konnte nicht geschlossen werden.')
    expect(reported).toHaveBeenCalled()
    await expect(store().close('a', id)).resolves.toBe(true)
    expect(store().stateOf('a')?.error).toBeNull()
    reported.mockRestore()
  })

  it('asks main only once while a close is being decided', async () => {
    const id = await open()
    let answer: (value: boolean) => void = () => {}
    bridge.close.mockImplementation(() => new Promise((resolve) => (answer = resolve)))

    const first = store().close('a', id)
    const again = store().close('a', id)
    answer(true)

    await expect(Promise.all([first, again])).resolves.toEqual([true, true])
    expect(bridge.close).toHaveBeenCalledExactlyOnceWith(id)
  })

  it('shows the right neighbour of a closed tab, else the left one, and focuses it', async () => {
    await open()
    await open()
    await open()
    store().activate('a', idOf(1))
    const before = store().stateOf('a')?.focusRequests ?? 0

    await store().close('a', idOf(1))
    expect(activeTitle()).toBe('zsh 3')
    expect(store().stateOf('a')?.focusRequests).toBe(before + 1)
    await store().close('a', idOf(1))
    expect(activeTitle()).toBe('zsh')

    // Closing a tab in the background leaves the one in front alone.
    await open()
    const focused = store().stateOf('a')?.focusRequests
    await store().close('a', idOf(0))
    expect(activeTitle()).toBe('zsh 2')
    expect(store().stateOf('a')?.focusRequests).toBe(focused)
  })

  // IDE-192: the question before a project closes is the closing store's (editor.test.ts).
  it('does not ask itself before a project with terminals closes', async () => {
    await open()

    await expect(useProjectsStore().close('a')).resolves.toBe(true)

    expect(bridge.confirmCloseProject).not.toHaveBeenCalled()
  })

  it('drops the terminals of a closed project, and only those', async () => {
    const id = await open()
    await open('b')

    await expect(useProjectsStore().close('a')).resolves.toBe(true)

    expect(display(0).disposed).toBe(true)
    expect(display(1).disposed).toBe(false)
    // The main process ends the programs when the project closes there.
    expect(bridge.close).not.toHaveBeenCalled()
    expect(store().stateOf('a')).toBeUndefined()
    expect(store().displayOf(id)).toBeUndefined()
    output({ id, data: 'late' })
    expect(display(0).received).toEqual([])
  })

  // IDE-166: the input of every terminal carries the title of its tab in its name.
  it('tells the display the title of its tab, also after the program or the user changed it', async () => {
    store().openShell('a')
    const id = idOf()
    expect(display().title).toBe('Shell')

    started({ title: 'zsh' })
    await settle()
    expect(display().title).toBe('zsh')

    store().rename('a', id, 'Datenbank')
    await settle()
    expect(display().title).toBe('Datenbank')
  })

  describe('renaming a tab', () => {
    it('shows the name the user gave, trimmed to one line', async () => {
      const id = await open()

      store().rename('a', id, '  Dev\n server  ')

      expect(titles()).toEqual(['Dev server'])
    })

    it('keeps the name when the program reports a title of its own afterwards', async () => {
      store().openShell('a')
      const id = idOf()

      store().rename('a', id, 'Datenbank')
      started({ title: 'zsh' })
      await settle()

      expect(titles()).toEqual(['Datenbank'])
      expect(tabs()).toMatchObject([{ status: 'running' }])
    })

    it('goes back to the automatic title for an empty name', async () => {
      await open()
      const id = await open()
      expect(titles()).toEqual(['zsh', 'zsh 2'])

      store().rename('a', id, 'Tests')
      store().rename('a', id, '   ')

      expect(titles()).toEqual(['zsh', 'zsh 2'])
    })

    it('resets to the title the program reported while the name stood', async () => {
      store().openShell('a')
      const id = idOf()
      store().rename('a', id, 'Tests')
      started({ title: 'zsh' })
      await settle()

      store().rename('a', id, '')

      expect(titles()).toEqual(['zsh'])
    })

    it('keeps the name of a tab that runs a script', async () => {
      const manifest = '/dev/a/package.json'
      store().runScript('a', manifest, 'dev')
      const id = idOf()

      store().rename('a', id, 'Server')
      started({ title: 'dev' })
      await settle()
      expect(titles()).toEqual(['Server'])

      store().rename('a', id, '')
      expect(titles()).toEqual(['dev'])
    })

    it('does not use the name for the numbers that tell tabs apart', async () => {
      const first = await open()
      store().rename('a', first, 'Server')

      await open()

      expect(titles()).toEqual(['Server', 'zsh 2'])
    })

    it('cuts a long name and ignores tabs and projects that do not exist', async () => {
      const id = await open()

      store().rename('a', id, 'x'.repeat(200))
      store().rename('a', 'gone', 'Nothing')
      store().rename('unknown', id, 'Nothing')

      expect(titles()).toEqual(['x'.repeat(terminalTitleLimit)])
    })
  })

  describe('starting an ended terminal again (IDE-194)', () => {
    const manifest = '/dev/a/package.json'

    it('opens the shell anew in the same tab, in a new terminal, and gives it the cursor', async () => {
      const id = await open()
      exit({ id, exitCode: 0, signal: null })
      const requests = store().stateOf('a')?.focusRequests ?? 0
      bridge.openShell.mockClear()

      store().restart('a', id)

      const again = idOf()
      expect(again).not.toBe(id)
      expect(bridge.openShell).toHaveBeenCalledExactlyOnceWith('a', again, { cols: 80, rows: 24 })
      expect(tabs()).toMatchObject([{ status: 'starting', exitCode: null }])
      expect(tabs()).toHaveLength(1)
      expect(store().stateOf('a')?.activeId).toBe(again)
      expect(store().stateOf('a')?.focusRequests).toBe(requests + 1)
      expect(store().displayOf(id)).toBeUndefined()
      expect(display(0).disposed).toBe(true)
      started({ title: 'zsh' })
      await settle()
      expect(tabs()).toMatchObject([{ status: 'running' }])
      // The old terminal's late word does not touch the new tab.
      exit({ id, exitCode: 9, signal: null })
      expect(tabs()).toMatchObject([{ status: 'running', exitCode: null }])
    })

    it('runs the script again, with the same package.json and name', async () => {
      store().runScript('a', manifest, 'dev')
      const id = idOf()
      started({ title: 'dev' })
      await settle()
      exit({ id, exitCode: 1, signal: null })
      bridge.runScript.mockClear()

      store().restart('a', id)

      expect(bridge.runScript).toHaveBeenCalledExactlyOnceWith(
        'a',
        idOf(),
        { cols: 80, rows: 24 },
        manifest,
        'dev',
      )
      expect(titles()).toEqual(['dev'])
    })

    it('also starts a terminal again that could not be started, and keeps its name', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      store().openShell('a')
      const id = idOf()
      store().rename('a', id, 'Server')
      failed(new Error('no'))
      await settle()
      expect(tabs()).toMatchObject([{ status: 'failed' }])

      store().restart('a', id)

      expect(tabs()).toMatchObject([{ title: 'Server', status: 'starting' }])
    })

    it('leaves a terminal alone that still runs, and one that is not there', async () => {
      const id = await open()
      bridge.openShell.mockClear()

      store().restart('a', id)
      store().restart('a', 'gone')
      store().restart('unknown', id)

      expect(bridge.openShell).not.toHaveBeenCalled()
      expect(idOf()).toBe(id)
    })

    it('does not move the cursor into a tab that is not in front', async () => {
      const first = await open()
      await open()
      exit({ id: first, exitCode: 0, signal: null })
      const requests = store().stateOf('a')?.focusRequests ?? 0

      store().restart('a', first)

      expect(store().stateOf('a')?.focusRequests).toBe(requests)
      expect(store().stateOf('a')?.activeId).toBe(idOf(1))
    })
  })

  describe('running a script of a package.json', () => {
    const manifest = '/dev/a/packages/web/package.json'

    it('opens a new active tab named like the script, asking the main process for it', async () => {
      await open()

      store().runScript('a', manifest, 'build:web')

      const id = idOf(1)
      expect(bridge.runScript).toHaveBeenCalledExactlyOnceWith(
        'a',
        id,
        { cols: 80, rows: 24 },
        manifest,
        'build:web',
      )
      expect(tabs()).toMatchObject([{ title: 'zsh' }, { title: 'build:web', status: 'starting' }])
      expect(store().stateOf('a')?.activeId).toBe(id)
      // One for the shell that `open` made, one for this tab.
      expect(store().stateOf('a')?.focusRequests).toBe(2)

      started({ title: 'build:web' })
      await settle()

      expect(tabs()[1]).toMatchObject({ title: 'build:web', status: 'running' })
      exit({ id, exitCode: 0, signal: null })
      expect(tabs()[1]).toMatchObject({ status: 'exited', exitCode: 0 })
    })

    it('keeps the plain name when the same script runs twice', async () => {
      store().runScript('a', manifest, 'dev')
      started({ title: 'dev' })
      store().runScript('a', manifest, 'dev')
      started({ title: 'dev' })
      await settle()

      expect(titles()).toEqual(['dev', 'dev'])
    })

    it('does not leave the first shell of the project to open on top of it', () => {
      store().runScript('a', manifest, 'dev')
      store().openFirstShell('a')

      expect(bridge.openShell).not.toHaveBeenCalled()
      expect(tabs()).toHaveLength(1)
    })

    it('shows the terminal pane if the user had hidden it', () => {
      const layout = useLayoutStore()
      layout.toggleBottom('terminal')

      store().runScript('a', manifest, 'dev')

      expect(layout.bottomShown.terminal).toBe(true)
      expect(layout.bottomShown.gitLog).toBe(true)
    })

    it('marks a tab as not started when the main process refuses the script', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      store().runScript('a', manifest, 'gone')

      failed(new Error('The package.json has no script gone'))
      await settle()

      expect(tabs()).toMatchObject([{ title: 'gone', status: 'failed' }])
    })

    it('does nothing for a project that is not open', () => {
      store().runScript('unknown', manifest, 'dev')

      expect(bridge.runScript).not.toHaveBeenCalled()
    })
  })

  describe('for other programs in terminals', () => {
    it('connects a terminal to what the caller starts, with its extension', async () => {
      const start = vi.fn(async () => ({ title: 'Claude' }))
      const extend = vi.fn()
      const onStarted = vi.fn()
      const onExit = vi.fn()

      const connection = store().connect({ start, extend, onStarted, onExit })
      await settle()

      expect(start).toHaveBeenCalledExactlyOnceWith(connection.id, { cols: 80, rows: 24 })
      expect(display().options.extend).toBe(extend)
      // No limit of its own: the display keeps its default history.
      expect(display().options.scrollback).toBeUndefined()
      expect(connection.display).toBe(display())
      expect(onStarted).toHaveBeenCalledExactlyOnceWith({ title: 'Claude' })
      exit({ id: connection.id, exitCode: 1, signal: null })
      expect(onExit).toHaveBeenCalledExactlyOnceWith({
        id: connection.id,
        exitCode: 1,
        signal: null,
      })
      await expect(connection.close()).resolves.toBe(true)
      expect(display().disposed).toBe(true)
    })

    describe('a click on the path to an HTML file', () => {
      const clicked = async (): Promise<void> => {
        store().connect({ start: async () => ({ title: 'Claude' }) })
        await settle()
        display().options.openHtml('/Users/x/Other/re-local/index.html')
        await settle()
      }

      it('asks the main process to open it, and says nothing if that works', async () => {
        await clicked()

        expect(bridge.openHtml).toHaveBeenCalledExactlyOnceWith('/Users/x/Other/re-local/index.html')
        expect(store().linkNotice).toBeNull()
      })

      it('says so when the file is gone, until it is dismissed or the next one opens', async () => {
        bridge.openHtml.mockResolvedValueOnce({ ok: false, reason: 'missing' })
        await clicked()

        expect(store().linkNotice).toBe('„index.html“ ist nicht mehr da.')

        store().dismissLinkNotice()
        expect(store().linkNotice).toBeNull()

        bridge.openHtml.mockResolvedValueOnce({ ok: false, reason: 'denied' })
        display().options.openHtml('/a/secret.html')
        await settle()
        expect(store().linkNotice).toBe('„secret.html“ darf nicht gelesen werden.')

        display().options.openHtml('/a/ok.html')
        await settle()
        expect(store().linkNotice).toBeNull()
      })

      it('says so when the main process refuses or fails', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        bridge.openHtml.mockRejectedValueOnce(new Error('Not an HTML file'))
        await clicked()

        expect(store().linkNotice).toBe('„index.html“ konnte nicht geöffnet werden.')
        expect(error).toHaveBeenCalledOnce()

        bridge.openHtml.mockResolvedValueOnce({ ok: false, reason: 'failed' })
        display().options.openHtml('/a/b.html')
        await settle()
        expect(store().linkNotice).toBe('„b.html“ konnte nicht geöffnet werden.')
      })
    })

    it('drops a connection without ending anything', async () => {
      const connection = store().connect({ start: async () => ({ title: 'Claude' }) })
      await settle()

      connection.dispose()

      expect(display().disposed).toBe(true)
      expect(bridge.close).not.toHaveBeenCalled()
      output({ id: connection.id, data: 'late' })
      expect(display().received).toEqual([])
    })
  })
})
