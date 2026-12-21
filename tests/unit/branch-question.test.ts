// @vitest-environment jsdom
// The question before a branch switch (IDE-197): "Abbrechen" has the focus as soon as the
// question is on screen, without a parent that has to ask for it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import type { BranchEntry } from '../../src/renderer/src/git/branch-list'
import BranchQuestion from '../../src/renderer/src/components/git/BranchQuestion.vue'

let app: App | null = null
let host: HTMLElement

const entry = {
  id: 'local:feature',
  label: 'feature',
  current: false,
  elsewhere: null,
  choice: { kind: 'local', name: 'feature' },
} as unknown as BranchEntry

function mount(handlers: { onAbort?: () => void; onConfirm?: () => void } = {}): void {
  app = createApp({
    render: () =>
      h(BranchQuestion, {
        entry,
        warning: { unsaved: ['/p/a/x.ts'], uncommitted: 2 },
        root: '/p/a',
        ...handlers,
      }),
  })
  app.mount(host)
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
})

describe('BranchQuestion', () => {
  it('puts the focus on "Abbrechen" when it comes up', async () => {
    mount()
    await nextTick()
    const abort = host.querySelector<HTMLButtonElement>('.actions button')
    expect(document.activeElement).toBe(abort)
  })

  // The branch list and the window of worktrees can both be open, each with its question (IDE-176).
  it('names itself by an id that no other question has', () => {
    const warning = { unsaved: [], uncommitted: 1 }
    app = createApp({
      render: () => [
        h(BranchQuestion, { entry, warning, root: '/p/a' }),
        h(BranchQuestion, { entry, warning, root: '/p/a' }),
      ],
    })
    app.mount(host)

    const questions = [...host.querySelectorAll('.question')]
    const ids = questions.map((each) => each.getAttribute('aria-labelledby'))
    const titles = questions.map((each) => each.querySelector('h2')?.id)

    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    expect(titles).toEqual(ids)
  })

  it('answers with abort and confirm', () => {
    const onAbort = vi.fn()
    const onConfirm = vi.fn()
    mount({ onAbort, onConfirm })
    const [abort, confirm] = [...host.querySelectorAll<HTMLButtonElement>('.actions button')]
    abort?.click()
    confirm?.click()
    expect(onAbort).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
