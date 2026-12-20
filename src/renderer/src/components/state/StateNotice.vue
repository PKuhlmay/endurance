<script setup lang="ts">
import { computed } from 'vue'
import { show, t } from '../../i18n'
import { useStateStore } from '../../stores/state'

/** What could not be restored or saved; in the status bar and on the start screen. */
const state = useStateStore()
// The notices are kept as they came and written here, so a change of language rewrites them.
const text = computed(() => state.notices.map(show).join(' '))
</script>

<template>
  <span v-if="state.notices.length > 0" class="state-notice" role="status">
    <span class="text" :title="text">{{ text }}</span>
    <button type="button" :aria-label="t('state.notice.dismiss')" @click="state.dismissNotice()">
      ×
    </button>
  </span>
</template>

<style scoped>
.state-notice {
  display: flex;
  align-items: center;
  gap: var(--space-15);
  min-width: 0;
  color: var(--color-error);
}

/* One line in the status bar, which cuts it off; the start screen lets it wrap. */
.text {
  min-width: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  text-overflow: ellipsis;
}

button {
  flex: none;
  padding: 0 var(--space-1);
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
</style>
