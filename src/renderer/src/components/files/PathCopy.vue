<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '../../i18n'
import { isModalOpen } from '../../modal'
import { useEditorStore } from '../../stores/editor'
import { useFilesStore } from '../../stores/files'
import { useGitDiffStore } from '../../stores/git-diff'
import { useProjectsStore } from '../../stores/projects'
import { isCopyPathShortcut, typingTargets } from './path-menu'

/**
 * ⇧⌘C copies the relative path of the file in front, or of the row that has the focus in the
 * file tree, and a hidden message tells screen readers that it is done. Nothing changes on the
 * screen. The terminals and the Claude column keep the key to themselves.
 */
const projects = useProjectsStore()
const files = useFilesStore()
const editor = useEditorStore()
const diffs = useGitDiffStore()

const message = ref('')
let timers: ReturnType<typeof setTimeout>[] = []

// The text is emptied first, so that a second copy is read out again.
watch(
  () => files.copiedPaths,
  () => {
    timers.forEach(clearTimeout)
    message.value = ''
    timers = [
      setTimeout(() => (message.value = t('files.pathCopied')), 50),
      setTimeout(() => (message.value = ''), 3000),
    ]
  },
)

/** The path for the place where the key was pressed; null where the key is not ours. */
function pathFor(target: EventTarget | null, projectId: string): string | null {
  const element = target instanceof Element ? target : null
  // The terminal and the Claude column are xterm; text fields are for typing, a check box is not.
  if (element?.closest(typingTargets)) return null
  if (element?.closest('[data-files-tree]')) {
    return element.closest<HTMLElement>('[role="treeitem"]')?.dataset.path ?? null
  }
  return (
    editor.stateOf(projectId)?.activePath ?? diffs.frontOf(projectId)?.request.path ?? null
  )
}

function onKeydown(event: KeyboardEvent): void {
  if (!isCopyPathShortcut(event) || isModalOpen() || !projects.active) return
  const path = pathFor(event.target, projects.active.id)
  if (path === null) return
  event.preventDefault()
  void files.copyPath(projects.active.id, path, 'relative')
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  timers.forEach(clearTimeout)
})
</script>

<template>
  <p class="visually-hidden path-copied" role="status" data-testid="path-copied">{{ message }}</p>
</template>

<style scoped>
/* Fixed, so that it never adds to the height of the page below the workbench. */
.path-copied {
  position: fixed;
  top: 0;
  left: 0;
  margin: 0;
}
</style>
