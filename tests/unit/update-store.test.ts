import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUpdateStore } from '../../src/renderer/src/stores/update'
import type { UpdateApi, UpdateDialog } from '../../src/shared/update'

const notice: UpdateDialog = { kind: 'notice', text: 'Endurance ist auf dem neuesten Stand', failed: false }

function stubBridge(initial: UpdateDialog | null = null) {
  let push: (state: UpdateDialog | null) => void = () => {}
  const unsubscribe = vi.fn()
  const bridge: UpdateApi = {
    getState: vi.fn(async () => initial),
    onChanged: vi.fn((listener) => {
      push = listener
      return unsubscribe
    }),
    install: vi.fn(),
    dismiss: vi.fn(),
    skip: vi.fn(),
    openReleasePage: vi.fn(),
  }
  vi.stubGlobal('window', { endurance: { update: bridge } })
  return { bridge, push: (state: UpdateDialog | null) => push(state), unsubscribe }
}

describe('update store', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  it('shows what the main process says now, and what it says later', async () => {
    const { push } = stubBridge(notice)
    const store = useUpdateStore()

    await store.start()
    expect(store.dialog).toEqual(notice)

    push(null)
    expect(store.dialog).toBeNull()
  })

  it('does not let an older answer replace a newer push', async () => {
    const { bridge, push } = stubBridge(notice)
    let answer: (state: UpdateDialog | null) => void = () => {}
    vi.mocked(bridge.getState).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const store = useUpdateStore()

    const started = store.start()
    push(null)
    answer(notice)
    await started

    expect(store.dialog).toBeNull()
  })

  it('subscribes once, and stops on request', async () => {
    const { bridge, unsubscribe } = stubBridge()
    const store = useUpdateStore()

    await store.start()
    await store.start()
    expect(bridge.onChanged).toHaveBeenCalledOnce()

    store.stop()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('passes the answers of the dialog on', async () => {
    const { bridge } = stubBridge()
    const store = useUpdateStore()

    store.install()
    store.dismiss()
    store.skip()
    store.openReleasePage()

    expect(bridge.install).toHaveBeenCalledOnce()
    expect(bridge.dismiss).toHaveBeenCalledOnce()
    expect(bridge.skip).toHaveBeenCalledOnce()
    expect(bridge.openReleasePage).toHaveBeenCalledOnce()
  })
})
