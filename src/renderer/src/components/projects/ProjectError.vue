<script setup lang="ts">
import { useProjectsStore } from '../../stores/projects'
import AppNotice from '../app/AppNotice.vue'

/** What went wrong while opening or closing a project: in the status bar, or on the start screen. */
defineProps<{ compact?: boolean }>()
const projects = useProjectsStore()
</script>

<template>
  <AppNotice
    v-if="projects.error"
    :text="projects.error"
    kind="error"
    :compact="compact"
    data-testid="project-error"
    @dismiss="projects.dismissError()"
  />
</template>
