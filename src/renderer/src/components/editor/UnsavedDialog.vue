<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'

/**
 * Asks before a file tab or a project tab closes with unsaved text. There is one for the whole
 * window; it also connects the editor to the main process.
 */
const editor = useEditorStore()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

let disconnect: (() => void) | undefined
onMounted(() => {
  disconnect = editor.connect()
})
onBeforeUnmount(() => disconnect?.())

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
    class="unsaved"
    aria-labelledby="unsaved-title"
    aria-describedby="unsaved-message"
    @cancel.prevent="editor.answer('cancel')"
    @close="onClose"
  >
    <template v-if="editor.prompt">
      <h2 id="unsaved-title">{{ editor.prompt.title }}</h2>
      <p id="unsaved-message">{{ editor.prompt.message }}</p>
      <ul v-if="editor.prompt.files.length > 1">
        <li v-for="(file, index) in editor.prompt.files" :key="index">{{ file }}</li>
      </ul>
      <div class="actions">
        <button type="button" class="discard" @click="editor.answer('discard')">
          {{ t('editor.unsaved.discard') }}
        </button>
        <span class="space" />
        <button type="button" :autofocus="!editor.prompt.canSave" @click="editor.answer('cancel')">
          {{ t('editor.unsaved.cancel') }}
        </button>
        <button
          v-if="editor.prompt.canSave"
          type="button"
          class="primary"
          autofocus
          @click="editor.answer('save')"
        >
          {{ t('editor.unsaved.save') }}
        </button>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
.unsaved {
  width: 420px;
  max-width: calc(100vw - 32px);
  padding: 20px;
  border: 1px solid var(--color-line);
  border-radius: 10px;
  background: var(--color-surface);
  color: var(--color-text);
  -webkit-app-region: no-drag;
}

.unsaved::backdrop {
  background: var(--color-scrim);
}

h2 {
  margin: 0 0 8px;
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
  margin: 12px 0 0;
  padding-left: 20px;
  overflow: auto;
}

.actions {
  display: flex;
  gap: 8px;
  margin-top: 20px;
}

.space {
  flex: 1;
}

button {
  height: 30px;
  padding: 0 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: 6px;
  color: inherit;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.discard {
  color: var(--color-error);
}

.primary {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-surface);
  font-weight: 600;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
