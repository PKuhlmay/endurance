<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { t } from '../../i18n'
import NewSessionChoice from '../claude/NewSessionChoice.vue'

/**
 * The foot of the window "Zweige und Kopien": the buttons for a new branch and a new copy, the
 * forms they open, and the age of the measured sizes. What the buttons do is the window's.
 */
const props = defineProps<{
  project: Project | null
  creating: boolean
  copying: boolean
  busy: boolean
  /** The age of the measurement; null before there is one. */
  measuredText: string | null
  measuring: boolean
  /** Counts up when the field of the new branch is to have the focus again, after a failure. */
  nameFocusRequests: number
}>()
const newName = defineModel<string>('newName', { required: true })
const emit = defineEmits<{
  openCreating: []
  closeCreating: []
  create: []
  toggleCopy: []
  copyCreated: []
  cancelCopy: []
  measureAgain: []
}>()

const created = useTemplateRef<HTMLInputElement>('created')

// The field has the focus as soon as it is there, and again when the window asks for it.
watch(
  () => [props.creating, props.nameFocusRequests],
  async () => {
    if (!props.creating) return
    await nextTick()
    created.value?.focus()
  },
)
</script>

<template>
  <div v-if="copying && project" class="copy-form">
    <NewSessionChoice :project="project" @created="emit('copyCreated')" @cancel="emit('cancelCopy')" />
  </div>
  <form
    v-if="creating"
    class="create"
    @submit.prevent="emit('create')"
    @keydown.esc.stop.prevent="emit('closeCreating')"
  >
    <input
      ref="created"
      v-model="newName"
      type="text"
      class="field field--compact"
      :aria-label="t('git.branch.newName')"
      :placeholder="t('git.branch.newName')"
      :readonly="busy"
      autocomplete="off"
      spellcheck="false"
    />
    <!-- `aria-disabled`: an inactive button keeps the focus (IDE-171). -->
    <button
      type="submit"
      class="button button--small"
      :aria-disabled="busy || newName.trim() === '' ? true : undefined"
    >
      {{ t('git.branch.create') }}
    </button>
    <button type="button" class="button button--small" @click="emit('closeCreating')">
      {{ t('git.cancel') }}
    </button>
  </form>
  <div class="foot">
    <button
      type="button"
      class="button button--small"
      aria-haspopup="true"
      :aria-expanded="creating"
      @click="emit('openCreating')"
    >
      {{ t('git.worktree.newBranch') }}
    </button>
    <button
      type="button"
      class="button button--small"
      data-testid="new-copy"
      aria-haspopup="true"
      :aria-expanded="copying"
      @click="emit('toggleCopy')"
    >
      {{ t('git.worktree.newCopy') }}
    </button>
    <span class="measured">
      <span v-if="measuredText" data-testid="sizes-age">{{ measuredText }}</span>
      <span role="status">
        <span v-if="measuring" data-testid="sizes-measuring">
          {{ t('git.size.pending') }}
        </span>
      </span>
      <button
        type="button"
        class="button button--small"
        data-testid="sizes-remeasure"
        :aria-disabled="measuring ? true : undefined"
        @click="emit('measureAgain')"
      >
        {{ t('git.worktree.remeasure') }}
      </button>
    </span>
  </div>
</template>

<style scoped>
.foot,
.create {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.foot {
  flex-wrap: wrap;
  row-gap: var(--space-15);
}

.create {
  margin-bottom: var(--space-2);
}

/* The form of the Claude column, here without the column's frame. */
.copy-form {
  margin: 0 calc(-1 * var(--space-4)) var(--space-2);
}

.copy-form :deep(.choice) {
  max-height: none;
  padding: 0 var(--space-4);
  border-bottom: 0;
}

.measured {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
  margin-left: auto;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.create input {
  flex: 1;
  min-width: 0;
}
</style>
