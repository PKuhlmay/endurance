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
    class="icon-button"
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
