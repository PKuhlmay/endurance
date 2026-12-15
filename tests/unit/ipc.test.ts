import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIpcRegistrar } from '../../src/main/ipc/handle'
import { createEventSender } from '../../src/main/ipc/send'
import { isTrustedSender } from '../../src/main/ipc/sender'
import { subscribe } from '../../src/preload/subscribe'

const renderer = vi.hoisted(() => ({ on: vi.fn(), removeListener: vi.fn() }))
vi.mock('electron', () => ({ ipcRenderer: renderer }))

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

const isString = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number'

function setup(trusted: boolean) {
  let listener: Listener | undefined
  const handler = vi.fn((name: string, count: number) => `${name}:${count}`)
  const registrar = createIpcRegistrar(
    {
      handle: (_channel, registered) => {
        listener = registered as Listener
      },
      on: () => {
        throw new Error('not used here')
      },
    },
    () => trusted,
  )
  registrar.handle('demo:call', [isString, isNumber], handler)
  const call = async (...args: unknown[]): Promise<unknown> =>
    listener?.({} as IpcMainInvokeEvent, ...args)
  return { call, handler }
}

describe('IPC registrar', () => {
  it('passes valid arguments from a trusted sender to the handler', async () => {
    const { call, handler } = setup(true)

    await expect(call('a', 2)).resolves.toBe('a:2')
    expect(handler).toHaveBeenCalledExactlyOnceWith('a', 2)
  })

  it('rejects an untrusted sender without running the handler', async () => {
    const { call, handler } = setup(false)

    await expect(call('a', 2)).rejects.toThrow('demo:call: untrusted sender')
    expect(handler).not.toHaveBeenCalled()
  })

  it.each([
    ['a wrong type', ['a', '2']],
    ['a missing argument', ['a']],
    ['an extra argument', ['a', 2, true]],
  ])('rejects %s without running the handler', async (_label, args) => {
    const { call, handler } = setup(true)

    await expect(call(...args)).rejects.toThrow('demo:call: invalid arguments')
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('one-way messages', () => {
  function setup(trusted: boolean) {
    let receive: ((event: IpcMainEvent, ...args: unknown[]) => void) | undefined
    let channelName = ''
    const received = vi.fn((name: string, count: number) => void `${name}${count}`)
    const registrar = createIpcRegistrar(
      {
        handle: () => {},
        on: ((channel: string, registered: typeof receive) => {
          channelName = channel
          receive = registered
        }) as unknown as IpcMain['on'],
      },
      () => trusted,
    )
    registrar.on('demo:tell', [isString, isNumber], received)
    const tell = (...args: unknown[]): void => receive?.({} as IpcMainEvent, ...args)
    return { tell, received, channel: () => channelName }
  }
  afterEach(() => vi.restoreAllMocks())

  it('passes valid arguments from a trusted sender to the listener', () => {
    const { tell, received, channel } = setup(true)

    tell('a', 2)

    expect(channel()).toBe('demo:tell')
    expect(received).toHaveBeenCalledExactlyOnceWith('a', 2)
  })

  it.each([
    ['an untrusted sender', false, ['a', 2], 'untrusted sender'],
    ['a wrong type', true, ['a', '2'], 'invalid arguments'],
    ['a missing argument', true, ['a'], 'invalid arguments'],
    ['an extra argument', true, ['a', 2, true], 'invalid arguments'],
  ])('drops and logs a message with %s', (_label, trusted, args, reason) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { tell, received } = setup(trusted)

    expect(() => tell(...args)).not.toThrow()

    expect(received).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledExactlyOnceWith(`Blocked IPC message demo:tell: ${reason}`)
  })
})

// A file URI on Windows has a drive.
const drive = process.platform === 'win32' ? 'C:/' : ''
const pageUrl = `file:///${drive}Applications/Endurance.app/renderer/index.html`

describe('trusted sender', () => {
  const page = pageUrl
  const contents = {} as WebContents
  const frame = { url: page, parent: null }

  const check = (
    sender: unknown,
    senderFrame: unknown,
    expected: WebContents | null = contents,
  ): boolean =>
    isTrustedSender({ sender, senderFrame } as IpcMainInvokeEvent, expected, page)

  it('accepts only the main frame of our window showing our page', () => {
    expect(check(contents, frame)).toBe(true)
    expect(check({}, frame), 'another web contents').toBe(false)
    expect(check(contents, { url: page, parent: frame }), 'a subframe').toBe(false)
    expect(check(contents, { url: 'https://example.com/', parent: null }), 'other page').toBe(false)
    expect(check(contents, null), 'a frame that is gone').toBe(false)
    expect(check(contents, frame, null), 'no window').toBe(false)
  })
})

describe('events from the main process', () => {
  const page = pageUrl

  function setup(url: string | null, destroyed = false) {
    const send = vi.fn()
    const contents =
      url === null
        ? null
        : ({ send, isDestroyed: () => destroyed, mainFrame: { url } } as unknown as WebContents)
    createEventSender(() => contents, page)('demo:changed', { path: '/a' })
    return send
  }

  it('reach the window while it shows our page', () => {
    expect(setup(page)).toHaveBeenCalledExactlyOnceWith('demo:changed', { path: '/a' })
  })

  it('go nowhere else', () => {
    expect(setup('https://example.com/'), 'another page').not.toHaveBeenCalled()
    expect(setup(page, true), 'a destroyed window').not.toHaveBeenCalled()
    expect(() => setup(null), 'no window').not.toThrow()
  })

  it('arrive in the page without the Electron event, until it unsubscribes', () => {
    const listener = vi.fn()

    const unsubscribe = subscribe('demo:changed', listener)

    expect(renderer.on).toHaveBeenCalledExactlyOnceWith('demo:changed', expect.any(Function))
    const wrapped = renderer.on.mock.calls[0]?.[1] as (...args: unknown[]) => void
    wrapped({ sender: 'electron internals' }, { path: '/a' })
    expect(listener).toHaveBeenCalledExactlyOnceWith({ path: '/a' })

    expect(renderer.removeListener).not.toHaveBeenCalled()
    unsubscribe()
    expect(renderer.removeListener).toHaveBeenCalledExactlyOnceWith('demo:changed', wrapped)
  })
})
