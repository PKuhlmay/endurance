<script setup lang="ts">
import { show, t } from '../../i18n'
import type { CommitFailure } from '../../stores/git-commit'

/**
 * What the last commit did: why it failed, with git's and the hook's own words, or what it made.
 * The two live regions are always there and only their text comes and goes: a region that is
 * inserted together with its text is not read out reliably (IDE-172).
 */
defineProps<{
  failure: CommitFailure | null
  notice: string | null
  /**
   * No live regions: for a host that is hidden while it is empty, as a popover is, and that
   * says its text through `announce` instead.
   */
  quiet?: boolean
}>()
defineEmits<{ dismiss: [] }>()
</script>

<template>
  <div class="live" :role="quiet ? undefined : 'alert'">
    <div v-if="failure" class="feedback feedback--failure" data-testid="commit-failure">
      <div class="text">
        <p>{{ failure.text }}</p>
        <pre v-if="failure.detail" class="detail" tabindex="0" data-testid="commit-detail">{{
          show(failure.detail)
        }}</pre>
      </div>
      <button type="button" :aria-label="t('git.dismiss')" @click="$emit('dismiss')">×</button>
    </div>
  </div>
  <div class="live" :role="quiet ? undefined : 'status'">
    <div v-if="!failure && notice" class="feedback feedback--notice" data-testid="commit-notice">
      <p class="text">{{ notice }}</p>
      <button type="button" :aria-label="t('git.dismiss')" @click="$emit('dismiss')">×</button>
    </div>
  </div>
</template>

<style scoped>
/* An empty region takes no room: the gap of the form that holds it is taken back. */
.live:empty {
  margin-bottom: -8px;
}

.feedback {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--font-size-small);
}

.feedback--failure {
  color: var(--color-error);
}

.feedback--notice {
  color: var(--color-success);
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
  margin: var(--space-1) 0 0;
  padding: var(--space-15) var(--space-2);
  overflow: auto;
  background: var(--color-ground);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  font-family: var(--font-code);
  font-size: var(--font-size-small);
}

button {
  padding: 0 var(--space-15);
  background: none;
  border: 0;
  border-radius: var(--radius);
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
