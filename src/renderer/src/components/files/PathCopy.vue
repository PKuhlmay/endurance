<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { isModalOpen } from '../../modal'
import { useEditorStore } from '../../stores/editor'
import { useFilesStore, type ErrorOrigin } from '../../stores/files'
import { useGitDiffStore } from '../../stores/git-diff'
import { useProjectsStore } from '../../stores/projects'
import { isCopyPathShortcut, typingTargets } from './path-menu'

/**
 * ⇧⌘C copies the relative path of the file in front, or of the row that has the focus in the
 * file tree. That it is done is a note where the key was pressed (`FilesNotice.vue`), which the
 * notice also says to a screen reader. The terminals and the Claude column keep the key to
 * themselves.
 */
const projects = useProjectsStore()
const files = useFilesStore()
const editor = useEditorStore()
const diffs = useGitDiffStore()

/** The path for the place where the key was pressed; null where the key is not ours. */
function pathFor(
  target: EventTarget | null,
  projectId: string,
): { path: string; origin: ErrorOrigin } | null {
  const element = target instanceof Element ? target : null
  // The terminal and the Claude column are xterm; text fields are for typing, a check box is not.
  if (element?.closest(typingTargets)) return null
  if (element?.closest('[data-files-tree]')) {
    const path = element.closest<HTMLElement>('[role="treeitem"]')?.dataset.path
    return path === undefined ? null : { path, origin: 'tree' }
  }
  const path = editor.stateOf(projectId)?.activePath ?? diffs.frontOf(projectId)?.request.path
  return path === undefined ? null : { path, origin: 'editor' }
}

function onKeydown(event: KeyboardEvent): void {
  if (!isCopyPathShortcut(event) || isModalOpen() || !projects.active) return
  const found = pathFor(event.target, projects.active.id)
  if (found === null) return
  event.preventDefault()
  void files.copyPath(projects.active.id, found.path, 'relative', found.origin)
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <!-- Nothing to draw: the key is all this component handles. -->
  <span hidden />
</template>
