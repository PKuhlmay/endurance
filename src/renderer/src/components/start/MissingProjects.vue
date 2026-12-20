<script setup lang="ts">
import type { RecentProject } from '../../../../shared/start'
import { t } from '../../i18n'

/** Recent projects whose folder is gone. It may come back, so only the user removes them. */
defineProps<{ projects: readonly RecentProject[] }>()
defineEmits<{ remove: [root: string] }>()
</script>

<template>
  <section v-if="projects.length > 0" class="missing">
    <h2 id="missing-projects-title">{{ t('start.missing.heading') }}</h2>
    <ul aria-labelledby="missing-projects-title">
      <li v-for="project in projects" :key="project.root">
        <span class="what">
          <span class="name">{{ project.name }}</span>
          <span class="path" :title="project.root">{{ project.displayPath }}</span>
        </span>
        <button
          type="button"
          class="start-button"
          :aria-label="t('start.missing.removeLabel', { name: project.name })"
          @click="$emit('remove', project.root)"
        >
          {{ t('start.missing.remove') }}
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.missing {
  margin-top: var(--space-4);
}

h2 {
  margin: 0 var(--space-1) var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-ui);
  font-weight: 500;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: var(--space-2) var(--space-3);
  color: var(--color-text-muted);
}

.what {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.name,
.path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.name {
  font-weight: 600;
}

.path {
  font-family: var(--font-code);
  font-size: var(--font-size-code);
}

button {
  min-height: 30px;
  white-space: nowrap;
  font-size: var(--font-size-ui);
}
</style>
