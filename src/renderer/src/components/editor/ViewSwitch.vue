<script setup lang="ts">
/**
 * The switch in the header of the editor between the text of a file and a rendered view of it
 * ("Bild" for an SVG, "Vorschau" for Markdown).
 */
import { t } from '../../i18n'

defineProps<{
  /** The name of the rendered view. */
  label: string
  rendered: boolean
}>()
const emit = defineEmits<{ choose: [rendered: boolean] }>()
</script>

<template>
  <div class="view-switch" role="group" :aria-label="t('editor.viewSwitch.label')" data-testid="view-switch">
    <button type="button" :aria-pressed="!rendered" @click="emit('choose', false)">
      {{ t('editor.viewSwitch.text') }}
    </button>
    <button type="button" :aria-pressed="rendered" @click="emit('choose', true)">
      {{ label }}
    </button>
  </div>
</template>

<style scoped>
.view-switch {
  display: flex;
  flex: none;
  height: var(--control-height-xs);
  overflow: hidden;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
}

button {
  padding: 0 10px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

button + button {
  border-left: 1px solid var(--color-line-strong);
}

button:hover:not([aria-pressed='true']) {
  background: var(--color-hover);
}

button[aria-pressed='true'] {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-ring);
  color: var(--color-text);
  font-weight: 500;
}

button:focus-visible {
  outline-offset: var(--focus-offset-inset);
}
</style>
