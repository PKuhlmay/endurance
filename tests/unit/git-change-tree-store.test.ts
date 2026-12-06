import { createPinia, setActivePinia } from 'pinia'
import { computed } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitChangeTreeStore } from '../../src/renderer/src/stores/git-change-tree'
import { useProjectsStore } from '../../src/renderer/src/stores/projects'
import type { Project } from '../../src/shared/projects'

const app: Project = { id: 'id-app', root: '/p/app', name: 'app' }
const other: Project = { id: 'id-other', root: '/p/other', name: 'other' }

beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('window', { endurance: { projects: { close: async () => {} } } })
  useProjectsStore().show([app, other])
})

describe('useGitChangeTreeStore', () => {
  it('has every folder open until the user closes it', () => {
    const tree = useGitChangeTreeStore()
    expect(tree.isExpanded(app.id, 'src')).toBe(true)
    expect(tree.isExpanded(app.id, 'src/a/b')).toBe(true)
  })

  it('closes and opens one folder, and leaves the others', () => {
    const tree = useGitChangeTreeStore()
    tree.setExpanded(app.id, 'src', false)
    expect(tree.isExpanded(app.id, 'src')).toBe(false)
    expect(tree.isExpanded(app.id, 'src/a')).toBe(true)
    tree.setExpanded(app.id, 'src', true)
    expect(tree.isExpanded(app.id, 'src')).toBe(true)
  })

  it('toggles', () => {
    const tree = useGitChangeTreeStore()
    tree.toggle(app.id, 'docs')
    expect(tree.isExpanded(app.id, 'docs')).toBe(false)
    tree.toggle(app.id, 'docs')
    expect(tree.isExpanded(app.id, 'docs')).toBe(true)
  })

  it('keeps the folders of each project apart', () => {
    const tree = useGitChangeTreeStore()
    tree.setExpanded(app.id, 'src', false)
    expect(tree.isExpanded(other.id, 'src')).toBe(true)
  })

  it('starts over when a project is closed and opened again', async () => {
    const tree = useGitChangeTreeStore()
    tree.setExpanded(app.id, 'src', false)
    await useProjectsStore().close(app.id)
    useProjectsStore().show([app])
    expect(tree.isExpanded(app.id, 'src')).toBe(true)
  })

  it('knows nothing of a project that is not open', () => {
    const tree = useGitChangeTreeStore()
    tree.setExpanded('id-unknown', 'src', false)
    expect(tree.isExpanded('id-unknown', 'src')).toBe(true)
  })

  it('is reactive: a computed in a view notices a change', () => {
    const tree = useGitChangeTreeStore()
    const open = computed(() => tree.isExpanded(app.id, 'src'))
    expect(open.value).toBe(true)
    tree.setExpanded(app.id, 'src', false)
    expect(open.value).toBe(false)
  })
})
