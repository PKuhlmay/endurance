<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'
import { t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'

/**
 * Asks before a file tab or a project tab closes with unsaved text. There is one for the whole
 * window.
 */
const editor = useEditorStore()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

watch(
  () => editor.prompt,
  (prompt) => {
    if (prompt) dialog.value?.showModal()
    else dialog.value?.close()
  },
  { flush: 'post' },
)

// The browser may close the dialog by itself after a second Escape. That answers "cancel".
function onClose(): void {
  if (editor.prompt && !dialog.value?.open) editor.answer('cancel')
}
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog unsaved"
    aria-labelledby="unsaved-title"
    aria-describedby="unsaved-message"
    @cancel.prevent="editor.answer('cancel')"
    @close="onClose"
  >
    <template v-if="editor.prompt">
      <h2 id="unsaved-title">{{ editor.prompt.title }}</h2>
      <p id="unsaved-message">{{ editor.prompt.message }}</p>
      <ul v-if="editor.prompt.files.length > 1 || editor.prompt.proceed">
        <li v-for="(file, index) in editor.prompt.files" :key="index">{{ file }}</li>
      </ul>
      <div class="actions">
        <button
          v-if="!editor.prompt.proceed"
          type="button"
          class="button discard"
          @click="editor.answer('discard')"
        >
          {{ t('editor.unsaved.discard') }}
        </button>
        <button
          type="button"
          class="button"
          :autofocus="!editor.prompt.canSave"
          @click="editor.answer('cancel')"
        >
          {{ t('editor.unsaved.cancel') }}
        </button>
        <button
          v-if="editor.prompt.canSave"
          type="button"
          class="button button--primary"
          autofocus
          @click="editor.answer('save')"
        >
          {{ editor.prompt.proceed ?? t('editor.unsaved.save') }}
        </button>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
.unsaved {
  width: 420px;
  max-width: calc(100vw - var(--dialog-inset-x));
  /* A long message or a low window: the dialog scrolls instead of running off the window. */
  max-height: calc(100vh - var(--dialog-inset-y));
  overflow: auto;
}

h2 {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-ui);
  font-weight: 600;
  overflow-wrap: anywhere;
}

p {
  margin: 0;
  color: var(--color-text-secondary);
}

ul {
  max-height: 160px;
  margin: var(--space-3) 0 0;
  padding-left: var(--space-5);
  overflow: auto;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-5);
}

.discard {
  margin-right: auto;
  color: var(--color-error);
}
</style>
