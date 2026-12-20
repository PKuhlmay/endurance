<script setup lang="ts">
import { t } from '../../i18n'
import { useTerminalStore } from '../../stores/terminal'

/** Why a click on a path to an HTML file in a terminal or Claude session opened nothing. */
const terminal = useTerminalStore()
</script>

<template>
  <span v-if="terminal.linkNotice" class="link-notice" role="alert">
    <span class="text" :title="terminal.linkNotice">{{ terminal.linkNotice }}</span>
    <button type="button" :aria-label="t('terminal.link.dismiss')" @click="terminal.dismissLinkNotice()">
      ×
    </button>
  </span>
</template>

<style scoped>
.link-notice {
  display: flex;
  align-items: center;
  gap: var(--space-15);
  min-width: 0;
  color: var(--color-error);
}

.text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
