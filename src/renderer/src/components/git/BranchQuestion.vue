<script setup lang="ts">
import { computed, onMounted, useId, useTemplateRef } from 'vue'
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
/** Not a fixed id: the branch list and the window of worktrees can each have a question. */
const titleId = useId()

/** The files of the question, as the project's folder sees them. */
const unsavedText = computed(() => {
  const names = props.warning.unsaved
    .slice(0, maxNamedFiles)
    .map((path) => belowRoot(props.root, path))
  const rest = props.warning.unsaved.length - names.length
  const list = names.join(', ')
  return rest > 0 ? t('git.andMore', { list, count: rest }) : list
})

// "Abbrechen" has the focus as soon as the question is there: the one answer that costs nothing.
onMounted(() => abort.value?.focus())
</script>

<template>
  <div class="question" role="group" :aria-labelledby="titleId">
    <h2 :id="titleId">{{ t('git.branchQuestion.title', { branch: entry.label }) }}</h2>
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
      <button ref="abort" type="button" class="button" @click="emit('abort')">
        {{ t('git.cancel') }}
      </button>
      <button type="button" class="button button--primary" @click="emit('confirm')">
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
</style>
