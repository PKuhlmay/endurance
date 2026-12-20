<script setup lang="ts">
import { computed, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { keepFocus } from '../../a11y/focus'
import { useSearchStore } from '../../stores/search'
import UsagesPane from '../code/UsagesPane.vue'
import FilesPane from '../files/FilesPane.vue'
import ProblemsPane from '../problems/ProblemsPane.vue'
import SearchPane from '../search/SearchPane.vue'
import { focusTarget } from './area-focus'

/**
 * The upper part of the left column of one project: the file tree, the search, the usages or the
 * problems.
 */
const props = defineProps<{
  project: Project
  /** Whether this project is in front. */
  active: boolean
}>()

const search = useSearchStore()
const view = computed(() => search.stateOf(props.project.id)?.view ?? 'files')

// The view that had the focus goes inert when another one takes its place, and the focus falls
// to the page: it follows into the new view (IDE-171). Focus elsewhere stays where it is.
watch(view, () => {
  if (props.active) keepFocus(() => focusTarget('files'))
})
</script>

<template>
  <!-- Both stay as they are, with their scroll positions; only one can be seen. -->
  <div class="left-column">
    <div
      class="view"
      :class="{ 'view--hidden': view !== 'files' }"
      :inert="view !== 'files'"
    >
      <FilesPane :project="project" :active="active && view === 'files'" />
    </div>
    <div
      class="view"
      :class="{ 'view--hidden': view !== 'search' }"
      :inert="view !== 'search'"
    >
      <SearchPane :project="project" :active="active && view === 'search'" />
    </div>
    <div
      class="view"
      :class="{ 'view--hidden': view !== 'usages' }"
      :inert="view !== 'usages'"
    >
      <UsagesPane :project="project" />
    </div>
    <div
      class="view"
      :class="{ 'view--hidden': view !== 'problems' }"
      :inert="view !== 'problems'"
    >
      <ProblemsPane :project="project" />
    </div>
  </div>
</template>

<style scoped>
.left-column {
  display: grid;
  flex: 1;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  min-height: 0;
}

.view {
  display: flex;
  flex-direction: column;
  grid-area: 1 / 1;
  min-width: 0;
  min-height: 0;
}

/* Inherited, so that a hidden project hides both. */
.view--hidden {
  visibility: hidden;
}
</style>
