/**
 * IDE-84: which file tabs show the blame column, and what the menu says about it. The choice is
 * per tab and lives only as long as the tab: it hangs on the buffer, in memory, never saved.
 * The text of the column is read by `CodeView`, which also draws it.
 */
import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, watch } from 'vue'
import { t } from '../i18n'
import { isModalOpen } from '../modal'
import { useEditorStore, type FileBuffer } from './editor'
import { useGitStore } from './git'
import { useGitLogStore } from './git-log'
import { useGitMarkersStore } from './git-markers'
import { useProjectsStore } from './projects'

export const useGitBlameStore = defineStore('git-blame', () => {
  const projects = useProjectsStore()
  const editor = useEditorStore()
  const git = useGitStore()
  const markers = useGitMarkersStore()
  const log = useGitLogStore()

  /** The tabs that show the column. */
  const shown = reactive(new WeakSet<FileBuffer>())

  const isShown = (buffer: FileBuffer): boolean => shown.has(buffer)

  /** Whether blame can be shown for the file: in a repository, and committed before. */
  function isAvailable(projectId: string, path: string): boolean {
    const status = git.stateOf(projectId)?.status
    if (status?.kind !== 'repository' || status.head.commit === null) return false
    if (markers.isIgnored(projectId, path)) return false
    // A file that git does not have yet, or knows under another name, has no history.
    const kind = markers.changeOf(projectId, path)?.kind
    return kind !== 'added' && kind !== 'renamed' && kind !== 'conflicted'
  }

  /** Shows the column of a file tab, or hides it. Showing is refused where blame has no answer. */
  function toggle(buffer: FileBuffer): void {
    if (shown.has(buffer)) shown.delete(buffer)
    else if (isAvailable(buffer.projectId, buffer.path)) shown.add(buffer)
  }

  /** What the menu entry of a file tab says and whether it works. */
  const itemOf = (buffer: FileBuffer): { label: string; disabled: boolean } => ({
    label: isShown(buffer) ? t('git.blame.hide') : t('git.blame.show'),
    // It can always be hidden again.
    disabled: !isShown(buffer) && !isAvailable(buffer.projectId, buffer.path),
  })

  /** The file in front in the project in front. A comparison in front means no file. */
  const frontBuffer = computed((): FileBuffer | undefined => {
    const project = projects.active
    const path = project ? editor.stateOf(project.id)?.activePath : null
    return project && path ? editor.bufferOf(project.id, path) : undefined
  })

  /** What the menu bar item says: a primitive, so that only a real change is passed on. */
  const menuKey = computed(() => {
    const buffer = frontBuffer.value
    const available = buffer !== undefined && isAvailable(buffer.projectId, buffer.path)
    return `${available ? 1 : 0}${buffer !== undefined && isShown(buffer) ? 1 : 0}`
  })

  const bridge = window.endurance.git
  // From the first moment the store exists, which is when the first editor is made.
  const stopToggle = bridge.onToggleBlame(() => {
    const buffer = frontBuffer.value
    if (buffer !== undefined && !isModalOpen()) toggle(buffer)
  })
  onScopeDispose(stopToggle)
  watch(
    menuKey,
    (key) => {
      bridge
        .setBlameMenu({ available: key.startsWith('1'), shown: key.endsWith('1') })
        .catch((cause: unknown) => console.error(cause))
    },
    { immediate: true },
  )

  /** A click on an entry of the column: the history shows that commit. */
  function showCommit(projectId: string, commit: string): Promise<boolean> {
    return log.reveal(projectId, commit)
  }

  return { isShown, isAvailable, toggle, itemOf, showCommit }
})
