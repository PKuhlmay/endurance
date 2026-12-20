<script setup lang="ts">
import { show, t } from '../../i18n'
import type { CommitFailure } from '../../stores/git-commit'

/** What the last commit did: why it failed, with git's and the hook's own words, or what it made. */
defineProps<{ failure: CommitFailure | null; notice: string | null }>()
defineEmits<{ dismiss: [] }>()
</script>

<template>
  <div v-if="failure" class="feedback feedback--failure" role="alert" data-testid="commit-failure">
    <div class="text">
      <p>{{ failure.text }}</p>
      <pre v-if="failure.detail" class="detail" tabindex="0" data-testid="commit-detail">{{
        show(failure.detail)
      }}</pre>
    </div>
    <button type="button" :aria-label="t('git.dismiss')" @click="$emit('dismiss')">×</button>
  </div>
  <div v-else-if="notice" class="feedback feedback--notice" role="status" data-testid="commit-notice">
    <p class="text">{{ notice }}</p>
    <button type="button" :aria-label="t('git.dismiss')" @click="$emit('dismiss')">×</button>
  </div>
</template>

<style scoped>
.feedback {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: var(--font-size-small);
}

.feedback--failure {
  color: var(--color-error);
}

.feedback--notice {
  color: var(--color-working);
}

.text {
  flex: 1;
  min-width: 0;
  margin: 0;
}

.text p {
  margin: 0;
}

p,
.detail {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* Output of git and of hooks: their own line breaks, and long lines. */
.detail {
  max-height: 120px;
  margin: 4px 0 0;
  padding: 6px 8px;
  overflow: auto;
  background: var(--color-ground);
  border: 1px solid var(--color-line);
  border-radius: 6px;
  color: var(--color-text-secondary);
  font-family: var(--font-code);
  font-size: var(--font-size-small);
}

button {
  padding: 0 6px;
  background: none;
  border: 0;
  border-radius: 5px;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

button:focus-visible,
.detail:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}
</style>
