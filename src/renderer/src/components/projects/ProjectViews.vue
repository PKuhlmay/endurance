<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { useProjectsStore } from '../../stores/projects'

/**
 * Gives an area of the window one view per project: the default slot, once for each. Switching
 * tabs only changes which one is visible, so a view keeps its DOM, its scroll positions and
 * whatever runs in it. A view is mounted when its project first comes to the front, and
 * unmounted when the project closes.
 */
defineSlots<{ default(props: { project: Project; active: boolean }): unknown }>()

const projects = useProjectsStore()

// By object, not by id: a project that is closed and opened again starts with a new view.
const shown = reactive(new WeakSet<Project>())
watch(
  () => projects.active,
  (project) => {
    if (project) shown.add(project)
  },
  { immediate: true },
)
// In tab order, which never changes, so no view is ever moved in the DOM.
const mounted = computed(() => projects.projects.filter((project) => shown.has(project)))
</script>

<template>
  <div class="project-views">
    <div
      v-for="project in mounted"
      :key="project.id"
      class="project-view"
      :class="{ 'project-view--hidden': project.id !== projects.activeId }"
      :inert="project.id !== projects.activeId"
      :data-project-id="project.id"
    >
      <slot :project="project" :active="project.id === projects.activeId" />
    </div>
  </div>
</template>

<style scoped>
/* All views lie on top of each other. */
.project-views {
  display: grid;
  flex: 1;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

.project-view {
  display: flex;
  flex-direction: column;
  grid-area: 1 / 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* Not `display: none`: a hidden view keeps its size and scroll positions, so editors and
   terminals can still measure themselves and follow when the panes are resized. */
.project-view--hidden {
  visibility: hidden;
}
</style>
