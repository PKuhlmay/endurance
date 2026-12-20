<script setup lang="ts">
import { t } from '../../i18n'
import { useStateStore } from '../../stores/state'

/** What could not be restored or saved; in the status bar and on the start screen. */
const state = useStateStore()
</script>

<template>
  <span v-if="state.notice" class="state-notice" role="status">
    <span class="text" :title="state.notice">{{ state.notice }}</span>
    <button type="button" :aria-label="t('state.notice.dismiss')" @click="state.dismissNotice()">
      ×
    </button>
  </span>
</template>

<style scoped>
.state-notice {
  display: flex;
  align-items: center;
  gap: 6px;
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
  padding: 0 4px;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
</style>
