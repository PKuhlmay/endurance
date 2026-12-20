import { describe, expect, it, vi } from 'vitest'
import { registerUnsaved } from '../../src/main/editor/unsaved'
import { editorChannels } from '../../src/shared/editor'

// What the main process knows of the page's unsaved text (IDE-192).

function setup() {
  const listeners = new Map<string, (...args: never[]) => void>()
  const send = vi.fn()
  const registry = registerUnsaved({
    ipc: {
      on: (channel: string, _guards: unknown, listener: (...args: never[]) => void) => {
        listeners.set(channel, listener)
      },
    } as never,
    send,
    projects: { list: () => [{ id: 'p1', name: 'weather' }] } as never,
  })
  const tell = (channel: string, ...args: unknown[]): void =>
    (listeners.get(channel) as (...values: unknown[]) => void)(...args)
  return { registry, send, tell }
}

describe('the unsaved files that the page reported', () => {
  it('knows them by project name, and forgets a project that is gone', () => {
    const { registry, tell } = setup()
    expect(registry.unsaved()).toEqual([])

    tell(editorChannels.reportUnsaved, [
      { projectId: 'p1', files: ['a.ts'] },
      { projectId: 'gone', files: ['b.ts'] },
      { projectId: 'p1', files: [] },
    ])

    expect(registry.unsaved()).toEqual([{ project: 'weather', files: ['a.ts'] }])
  })
})

describe('saving everything for the main process', () => {
  it('asks the page and resolves with what it answers', async () => {
    const { registry, send, tell } = setup()

    const saving = registry.saveAll()
    const [channel, id] = send.mock.calls[0] as [string, number]
    expect(channel).toBe(editorChannels.saveAll)
    tell(editorChannels.savedAll, id, true)

    await expect(saving).resolves.toBe(true)
  })

  it('counts a failed save as a failure', async () => {
    const { registry, send, tell } = setup()

    const saving = registry.saveAll()
    tell(editorChannels.savedAll, (send.mock.calls[0] as [string, number])[1], false)

    await expect(saving).resolves.toBe(false)
  })

  it('ignores the answer to another request, and gives up when the page stays silent', async () => {
    vi.useFakeTimers()
    try {
      const { registry, send, tell } = setup()

      const saving = registry.saveAll()
      tell(editorChannels.savedAll, (send.mock.calls[0] as [string, number])[1] + 1, true)
      await vi.advanceTimersByTimeAsync(61_000)

      await expect(saving).resolves.toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
