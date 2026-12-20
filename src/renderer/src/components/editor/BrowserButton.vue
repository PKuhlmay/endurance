<script setup lang="ts">
/**
 * "Im Browser öffnen" in the header of the editor for an HTML file (IDE-96), the icon button
 * that WebStorm floats over such a file. The same action as the entry in the menu of the tab.
 */
import { t } from '../../i18n'

defineEmits<{ open: [] }>()
</script>

<template>
  <button
    type="button"
    class="browser-button"
    :aria-label="t('editor.browserButton')"
    :title="t('editor.browserButton')"
    @click="$emit('open')"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c3.2 3.2 3.2 14.8 0 18M12 3c-3.2 3.2-3.2 14.8 0 18" />
    </svg>
  </button>
</template>

<style scoped>
.browser-button {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--control-height-s);
  height: var(--control-height-s);
  padding: 0;
  background: none;
  border: 0;
  border-radius: var(--radius);
  color: var(--color-text-muted);
  cursor: pointer;
}

.browser-button:hover {
  background: var(--color-rail);
  color: var(--color-text);
}

.browser-button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
