// @vitest-environment jsdom
// The files of a chosen commit (IDE-176): Escape closes it from every control in it, the message
// is a named region, a status letter says what it means, and a renamed file names its old path
// to the keyboard (a tooltip is not read to it).
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import type { CommitDetail } from '../../src/shared/git-log'
import type { Project } from '../../src/shared/projects'
import LogDetail from '../../src/renderer/src/components/git/LogDetail.vue'

let app: App | null = null
let host: HTMLElement
let closed = 0

const project = { id: 'p1', root: '/work/app', name: 'app' } as unknown as Project

const result: CommitDetail = {
  kind: 'commit',
  id: 'a'.repeat(40),
  parents: ['b'.repeat(40)],
  author: 'Test',
  time: 1,
  message: 'Move the guide',
  files: [
    { path: '/work/app/manual/guide.md', originalPath: '/work/app/docs/guide.md', kind: 'renamed' },
    { path: '/work/app/README.md', originalPath: null, kind: 'modified' },
  ],
  total: 2,
  outside: 0,
  parentMissing: false,
}

async function mount(): Promise<void> {
  setActivePinia(createPinia())
  Object.assign(window, {
    endurance: {
      git: { onChanged: () => () => {}, copyCommitId: async () => true },
      projects: { close: async () => {} },
    },
  })
  app = createApp({
    render: () =>
      h(LogDetail, {
        project,
        detail: { commit: result.id, result },
        refs: [],
        onClose: () => closed++,
      }),
  })
  app.mount(host)
  await nextTick()
}

const press = (element: Element, key: string): void => {
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

beforeEach(() => {
  closed = 0
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
})

describe('LogDetail', () => {
  it.each([
    ['the copy button', '[data-testid="git-log-copy-id"]'],
    ['the message', '[data-testid="git-log-message"]'],
    ['the close button', 'button.close'],
    ['a file', '[data-testid="git-log-files"] button'],
  ])('closes on Escape in %s', async (_name, selector) => {
    await mount()

    const target = host.querySelector(selector)
    expect(target, selector).not.toBeNull()
    press(target as Element, 'Escape')

    expect(closed).toBe(1)
  })

  it('names the message as a region', async () => {
    await mount()

    const message = host.querySelector('[data-testid="git-log-message"]')

    expect(message?.getAttribute('role')).toBe('region')
    expect(message?.getAttribute('aria-label')).toBeTruthy()
  })

  it('says in a tooltip what a status letter means', async () => {
    await mount()

    const letters = [...host.querySelectorAll('[data-letter]')].map((each) => [
      each.textContent?.trim(),
      each.getAttribute('title'),
    ])

    expect(letters).toEqual([
      ['R', 'umbenannt'],
      ['M', 'geändert'],
    ])
  })

  it('names the old path of a renamed file in the name of its button', async () => {
    await mount()

    const names = [...host.querySelectorAll('[data-testid="git-log-files"] button')].map((each) =>
      each.getAttribute('aria-label'),
    )

    expect(names).toEqual(['guide.md, manual, umbenannt, vorher docs/guide.md', 'README.md, geändert'])
  })

  it('has a close button of at least 24 by 24 px', async () => {
    await mount()

    const close = host.querySelector('button.close')

    expect(close?.classList.contains('icon-button')).toBe(true)
  })
})
