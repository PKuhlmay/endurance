<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { useProjectsStore } from '../../stores/projects'
import { projectTabId, projectViewId, type ProjectViewArea } from './tab-order'

/**
 * Gives an area of the window one view per project: the default slot, once for each. Switching
 * tabs only changes which one is visible, so a view keeps its DOM, its scroll positions and
 * whatever runs in it. A view is mounted when its project first comes to the front, and
 * unmounted when the project closes. Each view is a panel of the project's tab (`aria-controls` on
 * the tab, `aria-labelledby` here), so that a screen reader says whose files, editor, terminal and
 * Claude it is in (IDE-176).
 */
const props = defineProps<{ area: ProjectViewArea }>()
defineSlots<{ default(props: { project: Project; active: boolean }): unknown }>()

const projects = useProjectsStore()

// In the order of the first showing, by object, not by id: a project that is closed and opened
// again starts with a new view. The tab order changes (IDE-127: move, park), so it must not
// decide the order here: Vue would move the views in the DOM, and a moved view loses its scroll
// positions and its focus (IDE-144).
const shown = shallowRef<Project[]>([])
watch(
  () => projects.active,
  (project) => {
    // Closed projects drop out here, so that the list does not hold them for good.
    const open = shown.value.filter((view) => projects.projects.includes(view))
    shown.value = project && !open.includes(project) ? [...open, project] : open
  },
  { immediate: true },
)
const mounted = computed(() => shown.value.filter((project) => projects.projects.includes(project)))
</script>

<template>
  <div class="project-views">
    <div
      v-for="project in mounted"
      :key="project.id"
      :id="projectViewId(props.area, project.id)"
      class="project-view"
      role="tabpanel"
      :aria-labelledby="projectTabId(project.id)"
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

/* Not `display: none`, which loses scroll positions and gives editors and terminals the size 0.
   The view keeps its place in the grid and what is in it (scroll positions, focus-less state),
   but the browser skips its layout and painting: dragging a separator or the window does not
   lay out the views of every open project (IDE-183). That leaves the box of the view itself,
   which is as large as the one in front: `visibility` takes it out of sight, too. */
.project-view--hidden {
  content-visibility: hidden;
  visibility: hidden;
}
</style>
