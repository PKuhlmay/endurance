<script setup lang="ts">
import { computed } from 'vue'
import type { Project } from '../../../../shared/projects'
import { t } from '../../i18n'
import { useCodeStore } from '../../stores/code'

/** What the last code feature (definition, rename) did or could not do, above the editor. */
const props = defineProps<{ project: Project }>()
const code = useCodeStore()
const notice = computed(() => code.stateOf(props.project.id)?.notice ?? null)
</script>

<template>
  <div
    v-if="notice"
    class="notice"
    :class="{ 'notice--error': notice.tone === 'error' }"
    :role="notice.tone === 'error' ? 'alert' : 'status'"
    data-testid="code-notice"
  >
    <p>{{ notice.text }}</p>
    <button
      type="button"
      :aria-label="t('code.notice.dismiss')"
      @click="code.dismissNotice(project.id)"
    >
      {{ t('code.notice.close') }}
    </button>
  </div>
</template>

<style scoped>
.notice {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-15) var(--space-4);
  background: var(--color-selection);
  border-bottom: 1px solid var(--color-line);
  color: var(--color-text);
}

.notice--error {
  background: var(--color-waiting-surface);
  color: var(--color-error);
}

p {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

button {
  flex: none;
  min-height: var(--control-height-s);
  white-space: nowrap;
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
