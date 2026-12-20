<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import type { BranchEntry } from '../../git/branch-list'
import { belowRoot } from '../../git/change-text'
import { t } from '../../i18n'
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
  const list = names.join(', ')
  return rest > 0 ? t('git.andMore', { list, count: rest }) : list
})

defineExpose({ focusAbort: () => abort.value?.focus() })
</script>

<template>
  <div class="question" role="group" aria-labelledby="branch-question-title">
    <h2 id="branch-question-title">{{ t('git.branchQuestion.title', { branch: entry.label }) }}</h2>
    <p v-if="warning.unsaved.length > 0" data-testid="branch-warning-unsaved">
      <strong>{{ t('git.branchQuestion.unsavedLead') }}</strong>
      {{ t('git.branchQuestion.unsaved', { files: unsavedText }) }}
    </p>
    <p v-if="warning.uncommitted === null" data-testid="branch-warning-unknown">
      <strong>{{ t('git.branchQuestion.uncommittedLead') }}</strong>
      {{ t('git.branchQuestion.uncommittedUnknown') }}
    </p>
    <p v-else-if="warning.uncommitted > 0" data-testid="branch-warning-uncommitted">
      <strong>{{ t('git.branchQuestion.uncommittedLead') }}</strong>
      {{ t('git.branchQuestion.uncommitted', { count: warning.uncommitted }) }}
    </p>
    <div class="actions">
      <button ref="abort" type="button" @click="emit('abort')">{{ t('git.cancel') }}</button>
      <button type="button" class="primary" @click="emit('confirm')">
        {{ t('git.branchQuestion.confirm') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.question {
  padding: var(--space-5);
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
  gap: var(--space-2);
  margin-top: var(--space-4);
}

button {
  min-height: 30px;
  padding: 0 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  white-space: nowrap;
  color: inherit;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.primary {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-on-accent);
  font-weight: 600;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
