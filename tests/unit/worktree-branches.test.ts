// @vitest-environment jsdom
// The branch list of the window "Zweige und Kopien" (IDE-197): what it shows, what it says
// about a branch that is somewhere else, and the keys that pick one.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import type { BranchListing } from '../../src/shared/git-branches'
import type { Worktree } from '../../src/shared/git-worktrees'
import WorktreeBranches from '../../src/renderer/src/components/git/WorktreeBranches.vue'
import type { BranchEntry } from '../../src/renderer/src/git/branch-list'

let app: App | null = null
let host: HTMLElement
const picked: BranchEntry[] = []

const listing: BranchListing = {
  ok: true,
  current: 'main',
  local: [
    { name: 'main', current: true, elsewhere: null },
    { name: 'feature', current: false, elsewhere: '/p/copy' },
    { name: 'fix', current: false, elsewhere: null },
  ],
  remote: [],
}

const worktrees = [
  { folder: '/p/main', name: 'p', isMain: true },
  { folder: '/p/copy', name: 'kopie', isMain: false },
] as unknown as Worktree[]

function mount(shown: BranchListing | null = listing): void {
  app = createApp({
    render: () =>
      h(
        'div',
        { 'data-stops': '' },
        h(WorktreeBranches, {
          listing: shown,
          worktrees,
          onPick: (entry: BranchEntry) => picked.push(entry),
        }),
      ),
  })
  app.mount(host)
}

const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-branch]')]
const key = (element: Element, name: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
  element.dispatchEvent(event)
  return event
}

beforeEach(() => {
  picked.length = 0
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
})

describe('WorktreeBranches', () => {
  it('lists the branches, marks the one that is checked out, and says where another one is', () => {
    mount()
    expect(rows().map((row) => row.querySelector('.branch-name')?.textContent)).toEqual([
      'main',
      'feature',
      'fix',
    ])
    expect(rows()[0]?.getAttribute('aria-current')).toBe('true')
    expect(rows()[1]?.getAttribute('aria-disabled')).toBe('true')
    expect(rows()[1]?.querySelector('.hint')?.textContent).toContain('kopie')
  })

  it('says that it is loading until there is a listing', () => {
    mount(null)
    expect(rows()).toHaveLength(0)
    expect(host.querySelector('.note')?.textContent).toBeTruthy()
  })

  it('narrows the list with the search field', async () => {
    mount()
    const field = host.querySelector<HTMLInputElement>('input')
    if (!field) throw new Error('no search field')
    field.value = 'fi'
    field.dispatchEvent(new Event('input'))
    await nextTick()
    expect(rows().map((row) => row.dataset.branch)).toEqual(['local:fix'])
  })

  it('picks the first branch with Enter in the search field, and keeps the key from the window', () => {
    mount()
    const field = host.querySelector('input')
    if (!field) throw new Error('no search field')
    let reachedWindow = false
    host.addEventListener('keydown', () => (reachedWindow = true))
    key(field, 'Enter')
    expect(picked.map(({ label }) => label)).toEqual(['main'])
    expect(reachedWindow).toBe(false)
  })

  it('goes from the search field into the list with the arrow down', () => {
    mount()
    const field = host.querySelector('input')
    if (!field) throw new Error('no search field')
    field.focus()
    key(field, 'ArrowDown')
    expect(document.activeElement).toBe(rows()[0])
  })

  it('picks a branch with Enter on its row, and with a click', () => {
    mount()
    key(rows()[2] as HTMLElement, 'Enter')
    rows()[0]?.click()
    expect(picked.map(({ label }) => label)).toEqual(['fix', 'main'])
  })
})
