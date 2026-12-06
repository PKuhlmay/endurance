<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import type { BranchEntry } from '../../git/branch-list'
import { belowRoot, countText } from '../../git/change-text'
import type { SwitchWarning } from '../../stores/git-branches'

/**
 * The question before a switch that may cost something: unsaved text in the editor, or changes
 * that are not committed. "Abbrechen" has the focus; Escape means the same, which the parent
 * handles. Used by the branch list of the status bar and by the window "Zweige und Kopien".
 */
const props = defineProps<{
  entry: BranchEntry
  warning: SwitchWarning
  /** The project's folder, from which the unsaved files are named. */
  root: string
}>()
const emit = defineEmits<{ abort: []; confirm: [] }>()

const maxNamedFiles = 5
const abort = useTemplateRef<HTMLButtonElement>('abort')

/** The files of the question, as the project's folder sees them. */
const unsavedText = computed(() => {
  const names = props.warning.unsaved
    .slice(0, maxNamedFiles)
    .map((path) => belowRoot(props.root, path))
  const rest = props.warning.unsaved.length - names.length
  return rest > 0 ? `${names.join(', ')} und ${rest} weitere` : names.join(', ')
})

defineExpose({ focusAbort: () => abort.value?.focus() })
</script>

<template>
  <div class="question" role="group" aria-labelledby="branch-question-title">
    <h2 id="branch-question-title">Zu „{{ entry.label }}“ wechseln?</h2>
    <p v-if="warning.unsaved.length > 0" data-testid="branch-warning-unsaved">
      <strong>Ungespeicherter Text im Editor:</strong> {{ unsavedText }}. Der Text bleibt
      erhalten. Ändert der Zweig eine dieser Dateien, fragt der Editor danach, welche Fassung
      gilt.
    </p>
    <p v-if="warning.uncommitted > 0" data-testid="branch-warning-uncommitted">
      <strong>Nicht committete Änderungen:</strong>
      {{ countText(warning.uncommitted, 'Datei', 'Dateien') }}. git nimmt sie mit, solange der
      Zweig dieselben Dateien nicht ändert. Sonst bricht git ab und lässt alles, wie es ist.
    </p>
    <div class="actions">
      <button ref="abort" type="button" @click="emit('abort')">Abbrechen</button>
      <button type="button" class="primary" @click="emit('confirm')">Trotzdem wechseln</button>
    </div>
  </div>
</template>

<style scoped>
.question {
  padding: 20px;
}

h2 {
  margin: 0 0 10px;
  font-size: var(--font-size-ui);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.question p {
  margin: 0 0 10px;
  color: var(--color-text-secondary);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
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
