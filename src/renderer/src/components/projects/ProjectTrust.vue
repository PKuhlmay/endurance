<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../i18n'
import { useProjectsStore } from '../../stores/projects'

/**
 * In the status bar, for a project whose folder the user does not trust (IDE-130): that it is
 * restricted, and the way to trust it. The button only makes the main process ask; the native
 * question is where trust is granted.
 */
const projects = useProjectsStore()

const restricted = computed(() => {
  const project = projects.active
  return project !== null && projects.isRestricted(project.id) ? project : null
})

function ask(): void {
  if (restricted.value) void projects.askTrust(restricted.value.id)
}
</script>

<template>
  <span
    v-if="restricted"
    class="project-trust"
    role="group"
    :aria-label="t('projects.trust.group')"
    :title="t('projects.trust.hint')"
    data-testid="project-restricted"
  >
    <span class="project-trust__text">{{ t('projects.trust.text') }}</span>
    <button
      type="button"
      class="project-trust__button"
      :aria-label="t('projects.trust.buttonLabel', { name: restricted.name })"
      data-testid="project-trust-button"
      @click="ask"
    >
      {{ t('projects.trust.button') }}
    </button>
  </span>
</template>

<style scoped>
.project-trust {
  display: inline-flex;
  flex: none;
  gap: var(--space-15);
  align-items: center;
  color: var(--color-waiting);
}

.project-trust__button {
  min-height: var(--control-height-xs);
  /* The padding is taken back, so that the text stays where it was. */
  margin: 0 -6px;
  padding: 0 var(--space-15);
  background: none;
  border: 0;
  border-radius: var(--radius-small);
  color: inherit;
  font: inherit;
  text-decoration: underline;
  white-space: nowrap;
  cursor: pointer;
}

.project-trust__button:hover {
  background: var(--color-selection);
}

.project-trust__button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
