<script setup lang="ts">
import { computed } from 'vue'
import { languageServerIds } from '../../../../shared/language'
import { t } from '../../i18n'
import { statusText } from '../../problems/problems'
import { useLanguageStore } from '../../stores/language'
import { useProblemsStore } from '../../stores/problems'
import { useProjectsStore } from '../../stores/projects'
import { useSearchStore } from '../../stores/search'

/**
 * How many errors and warnings the servers reported for the project in front, in the status
 * bar. A click opens the list. Nothing shows while no server runs for the project: then there
 * is nothing that could have found an error.
 */
const projects = useProjectsStore()
const problems = useProblemsStore()
const language = useLanguageStore()
const search = useSearchStore()

const counts = computed(() => (projects.active ? problems.countsOf(projects.active.id) : null))

const shown = computed(() => {
  const project = projects.active
  if (!project || !counts.value) return false
  const { errors, warnings, infos } = counts.value
  return (
    errors + warnings + infos > 0 ||
    languageServerIds.some((server) => language.viewOf(project.id, server)?.state === 'running')
  )
})

const text = computed(() => (counts.value ? statusText(counts.value) : ''))
const tone = computed(() => {
  if (!counts.value) return 'none'
  return counts.value.errors > 0 ? 'error' : counts.value.warnings > 0 ? 'warning' : 'none'
})

function open(): void {
  if (projects.active) search.showView(projects.active.id, 'problems')
}
</script>

<template>
  <button
    v-if="shown"
    type="button"
    class="problem-count"
    :class="`problem-count--${tone}`"
    data-testid="problem-count"
    :title="t('problems.show')"
    @click="open"
  >
    {{ text }}
  </button>
</template>

<style scoped>
.problem-count {
  flex: none;
  min-height: var(--control-height-xs);
  white-space: nowrap;
  /* The padding is taken back, so that the text stays where it was. */
  margin: 0 -6px;
  padding: 0 var(--space-15);
  background: none;
  border: 0;
  border-radius: var(--radius-small);
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.problem-count--error {
  color: var(--color-error);
}

.problem-count--warning {
  color: var(--color-waiting);
}

.problem-count:hover {
  background: var(--color-selection);
}

.problem-count:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
