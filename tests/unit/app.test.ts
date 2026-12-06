import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAppIpc } from '../../src/main/app'
import type { IpcRegistrar } from '../../src/main/ipc/handle'
import { useAppStore } from '../../src/renderer/src/stores/app'
import { appChannels } from '../../src/shared/app'

describe('app domain, main process', () => {
  it('answers with the name and version of the running app', async () => {
    const handlers = new Map<string, () => unknown>()
    const ipc: IpcRegistrar = {
      on: () => {},
      handle: (channel, _guards, handler) => {
        handlers.set(channel, handler as () => unknown)
      },
    }

    registerAppIpc(ipc, { getName: () => 'Endurance', getVersion: () => '1.2.3' })

    expect(await handlers.get(appChannels.getInfo)?.()).toEqual({
      name: 'Endurance',
      version: '1.2.3',
    })
  })
})

describe('app domain, store', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  const stubBridge = (getInfo: () => Promise<unknown>): void => {
    vi.stubGlobal('window', { endurance: { app: { getInfo } } })
  }

  it('loads the app info through the bridge', async () => {
    stubBridge(async () => ({ name: 'Endurance', version: '1.2.3' }))
    const store = useAppStore()

    await store.load()

    expect(store.info).toEqual({ name: 'Endurance', version: '1.2.3' })
    expect(store.failed).toBe(false)
  })

  it('records a failed call instead of throwing', async () => {
    stubBridge(async () => {
      throw new Error('blocked')
    })
    const store = useAppStore()

    await store.load()

    expect(store.failed).toBe(true)
    expect(store.info).toBeNull()
  })
})
