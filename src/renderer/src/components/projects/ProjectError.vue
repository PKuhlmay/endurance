<script setup lang="ts">
import { useProjectsStore } from '../../stores/projects'

/** What went wrong while opening or closing a project, in the status bar. */
const projects = useProjectsStore()
</script>

<template>
  <span v-if="projects.error" class="project-error" role="alert" :title="projects.error">
    {{ projects.error }}
  </span>
</template>

<style scoped>
.project-error {
  min-width: 0;
  overflow: hidden;
  color: var(--color-error);
  text-overflow: ellipsis;
}
</style>
