import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../src/renderer/src/stores/app'
import { useEditorStore } from '../../src/renderer/src/stores/editor'
import { useFontsStore } from '../../src/renderer/src/stores/fonts'
import { useGitWorktreesStore } from '../../src/renderer/src/stores/git-worktrees'
import { useJiraStore } from '../../src/renderer/src/stores/jira'
import { useLayoutStore } from '../../src/renderer/src/stores/layout'
import { useUpdateStore } from '../../src/renderer/src/stores/update'
import { useUsageStore } from '../../src/renderer/src/stores/usage'
import { fakeBridge } from './fake-bridge'

/**
 * What a store holds is read through its getters and changed through its actions (IDE-197): an
 * assignment from outside is refused, and the value stays.
 */
beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('document', { hidden: false, querySelector: () => null })
  vi.stubGlobal('window', {
    endurance: fakeBridge(),
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // Vue says so, in development, when a read-only value is assigned to.
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Assigns from outside the store, as a component or another store without the types would. */
function assign(store: object, key: string, value: unknown): void {
  ;(store as Record<string, unknown>)[key] = value
}

describe('what the stores hold', () => {
  it('is read only for the jira store, which has actions for what the window changes', () => {
    const jira = useJiraStore()
    assign(jira, 'search', 'Ticket')
    assign(jira, 'windowPinned', true)
    assign(jira, 'windowSize', { width: 1, height: 1 })
    assign(jira, 'list', { kind: 'loading' })
    assign(jira, 'view', { collapsed: ['IDE-1'], filters: [], activeFilter: 'x' })

    expect(jira.search).toBe('')
    expect(jira.windowPinned).toBe(false)
    expect(jira.windowSize).toEqual({ width: 560, height: 600 })
    expect(jira.list.kind).toBe('idle')
    expect(jira.view.collapsed).toEqual([])

    jira.setSearch('Ticket')
    jira.setWindowPinned(true)
    jira.setWindowSize(700, 500)
    expect(jira.search).toBe('Ticket')
    expect(jira.windowPinned).toBe(true)
    expect(jira.windowSize).toEqual({ width: 700, height: 500 })
  })

  it('is read only for the layout, which takes over what was kept through `take`', () => {
    const layout = useLayoutStore()
    assign(layout, 'preferred', { left: 1, right: 2, bottom: 3 })
    assign(layout, 'bottomShown', { terminal: false, gitLog: false })
    assign(layout, 'folded', { left: true, right: true })

    expect(layout.preferred).toEqual({ left: 250, right: 380, bottom: 250 })
    expect(layout.bottomShown).toEqual({ terminal: true, gitLog: true })
    expect(layout.folded).toEqual({ left: false, right: false })

    layout.take({ bottomShown: { terminal: false, gitLog: true }, foldedColumns: { left: true, right: false } })
    expect(layout.bottomShown).toEqual({ terminal: false, gitLog: true })
    expect(layout.folded).toEqual({ left: true, right: false })
    expect(layout.preferred, 'what was not given stays').toEqual({ left: 250, right: 380, bottom: 250 })

    layout.showBottom('terminal')
    layout.showBottom('gitLog')
    expect(layout.bottomShown).toEqual({ terminal: true, gitLog: true })
  })

  it('is read only for the window of the worktrees, the question of the editor and the others', () => {
    const worktrees = useGitWorktreesStore()
    assign(worktrees, 'windowPinned', true)
    expect(worktrees.windowPinned).toBe(false)

    assign(useEditorStore(), 'prompt', { title: 'x' })
    expect(useEditorStore().prompt).toBeNull()

    assign(useFontsStore(), 'sizes', { editor: 99, terminal: 99 })
    expect(useFontsStore().sizes.editor).not.toBe(99)

    assign(useUsageStore(), 'usage', { cpu: 1 })
    expect(useUsageStore().usage).toBeNull()

    assign(useUpdateStore(), 'dialog', { kind: 'x' })
    expect(useUpdateStore().dialog).toBeNull()

    assign(useAppStore(), 'failed', true)
    expect(useAppStore().failed).toBe(false)
  })
})
