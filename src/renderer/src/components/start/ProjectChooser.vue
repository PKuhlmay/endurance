<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'
import { t } from '../../i18n'
import StartScreen from './StartScreen.vue'

/**
 * The way to the start screen while projects are open. It lies over the workbench in a modal
 * dialog, so the workbench stays as it is and cannot be reached meanwhile.
 */
const shown = ref(false)
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
watch(dialog, (element) => element?.showModal(), { flush: 'post' })
</script>

<template>
  <button
    type="button"
    class="chooser-button"
    :aria-label="t('start.chooser.show')"
    :title="t('start.chooser.show')"
    aria-haspopup="dialog"
    @click="shown = true"
  >
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z"
        fill="none"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
    </svg>
  </button>
  <Teleport to="body">
    <dialog
      v-if="shown"
      ref="dialog"
      class="chooser"
      :aria-label="t('start.chooser.dialog')"
      @close.self="shown = false"
    >
      <StartScreen closable @opened="dialog?.close()" @close="dialog?.close()" />
    </dialog>
  </Teleport>
</template>

<style scoped>
.chooser-button {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 34px;
  margin-bottom: 1px;
  padding: 0;
  background: none;
  border: 0;
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.chooser-button:hover {
  background: var(--color-rail);
}

.chooser-button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -3px;
}

/* Covers the whole window, title bar included. */
.chooser {
  width: 100%;
  max-width: none;
  height: 100%;
  max-height: none;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  color: var(--color-text);
}
</style>
