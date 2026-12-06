<script setup lang="ts">
import { computed } from 'vue'
import { countText } from '../../git/change-text'
import { useGitStore } from '../../stores/git'
import { useProjectsStore } from '../../stores/projects'

/** How many files of the project in front have changes, in the status bar. */
const projects = useProjectsStore()
const git = useGitStore()

const text = computed(() => {
  const state = projects.active ? git.stateOf(projects.active.id) : undefined
  if (state?.status?.kind !== 'repository') return null
  const { total } = state.status
  return total === 0 ? 'Keine Änderungen' : countText(total, 'Änderung', 'Änderungen')
})
</script>

<template>
  <span v-if="text !== null" class="change-count" data-testid="git-change-count">{{ text }}</span>
</template>

<style scoped>
.change-count {
  flex: none;
}
</style>
