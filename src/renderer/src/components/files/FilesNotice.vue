<script setup lang="ts">
import { computed } from 'vue'
import type { Project } from '../../../../shared/projects'
import { keepFocus } from '../../a11y/focus'
import { useFilesStore, type ErrorOrigin } from '../../stores/files'
import AppNotice from '../app/AppNotice.vue'
import { focusTarget } from '../layout/area-focus'

/**
 * What the last file operation said, in the place where it was asked for (IDE-195): below the
 * tree for what was started in the tree, above the editor for what was started in its tabs or
 * its "Im Browser öffnen". The left column may show the search or the problems instead of the
 * tree by then, and the message would stand where nobody looks.
 */
const props = defineProps<{ project: Project; origin: ErrorOrigin }>()
const files = useFilesStore()
const state = computed(() => {
  const view = files.stateOf(props.project.id)
  return view?.origin === props.origin ? view : undefined
})

/** A harmless note goes by itself. */
const noteMs = 8000

function dismiss(): void {
  files.dismissMessage(props.project.id)
  keepFocus(() => focusTarget(props.origin === 'tree' ? 'files' : 'editor'))
}
</script>

<template>
  <AppNotice
    v-if="state?.error"
    :text="state.error"
    kind="error"
    data-testid="files-error"
    @dismiss="dismiss"
  />
  <AppNotice
    v-else-if="state?.notice"
    :text="state.notice"
    :auto-dismiss-ms="noteMs"
    data-testid="files-note"
    @dismiss="dismiss"
  />
</template>
