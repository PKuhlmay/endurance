<script setup lang="ts">
import { computed } from 'vue'
import { isCheckable } from '../../../../shared/git'
import { commitTypes } from '../../../../shared/git-commit'
import type { Project } from '../../../../shared/projects'
import { nameOf } from '../../git/change-text'
import { t } from '../../i18n'
import { mainKey } from '../../platform'
import { useGitStore } from '../../stores/git'
import { useGitCommitStore } from '../../stores/git-commit'
import { useGitSyncStore } from '../../stores/git-sync'
import CommitFeedback from './CommitFeedback.vue'

/**
 * The commit form below the changed files: type, ticket and message. The draft lives in the
 * store, so it survives switching tabs. Only the checked files go into the commit.
 */
const props = defineProps<{ project: Project }>()

const git = useGitStore()
const commits = useGitCommitStore()
const sync = useGitSyncStore()

const draft = computed(() => commits.stateOf(props.project.id))
const repository = computed(() => {
  const status = git.stateOf(props.project.id)?.status
  return status?.kind === 'repository' ? status : null
})
/** Without changes, the form is only there as long as it holds a message or something to say. */
const isShown = computed(
  () =>
    draft.value !== undefined &&
    ((repository.value?.changes.length ?? 0) > 0 ||
      draft.value.message !== '' ||
      draft.value.failure !== null ||
      draft.value.notice !== null),
)
const isDetached = computed(
  () => repository.value?.head.branch === null && repository.value.head.commit !== null,
)
const syncState = computed(() => sync.stateOf(props.project.id))
/** Not while a push or pull runs: it may be parking the very changes that would be committed. */
const canCommit = computed(
  () => commits.canCommit(props.project.id) && syncState.value?.running == null,
)
const canCommitAndPush = computed(() => sync.canCommitAndPush(props.project.id))

const hint = computed(() => {
  if (!draft.value) return ''
  if (draft.value.committing) return t('git.commitForm.hintCommitting')
  if (syncState.value?.running) return t('git.commitForm.hintSyncing')
  if (git.checkedChanges(props.project.id).length === 0) return t('git.commitForm.hintNoFiles')
  if (draft.value.message.trim() === '') return t('git.commitForm.hintNoMessage')
  return ''
})
/** A branch the server does not have yet is created there by the push. */
const creates = computed(() => sync.createsOnServer(props.project.id))
const pushHint = computed(() => {
  if (hint.value !== '') return hint.value
  if (repository.value?.head.branch === null) return t('git.commitForm.hintNothingToPush')
  if (creates.value) return t('git.commitForm.hintCreates')
  return ''
})
/** Both halves of "Commit und Push" show where it is. */
const pushLabel = computed(() => {
  if (syncState.value?.running === 'push' && syncState.value.afterCommit) {
    return creates.value ? t('git.commitForm.creating') : t('git.commitForm.pushing')
  }
  if (draft.value?.committing && syncState.value?.afterCommit) return t('git.commitForm.committing')
  return creates.value ? t('git.commitForm.commitAndCreate') : t('git.commitForm.commitAndPush')
})
/** How many of the files that can be checked are, so that "all" is not taken for granted. */
const selection = computed(() => {
  const changes = repository.value?.changes.filter(isCheckable) ?? []
  const checked = changes.filter((change) => git.isChecked(props.project.id, change)).length
  return { checked, count: changes.length }
})
const commitLabel = computed(() => {
  if (draft.value?.committing && !syncState.value?.afterCommit) return t('git.commitForm.committing')
  return selection.value.count > 0
    ? t('git.commitForm.commitSelected', selection.value)
    : t('git.commitForm.commit')
})
/** The checked files that only part of is staged: what is committed is not what is on disk. */
const partlyStaged = computed(() =>
  git
    .checkedChanges(props.project.id)
    .filter((change) => change.partlyStaged)
    .map((change) => nameOf(change.path)),
)
const partlyStagedHint = computed(() => {
  if (partlyStaged.value.length === 0) return ''
  const names = partlyStaged.value.slice(0, 3).map((name) => t('git.quoted', { text: name }))
  const list = names.join(', ')
  return t('git.commitForm.partlyStaged', {
    list: partlyStaged.value.length > 3
      ? t('git.andMore', { list, count: partlyStaged.value.length - 3 })
      : list,
    count: partlyStaged.value.length,
  })
})

/** ⌘↩ on a Mac, Strg+Eingabe elsewhere. */
function commitOnMainKey(event: KeyboardEvent): void {
  if (!mainKey(event)) return
  event.preventDefault()
  void commit()
}

function commit(): void {
  // The shortcut gets here too, with the button disabled.
  if (syncState.value?.running) return
  void commits.commit(props.project.id)
}

function commitAndPush(): void {
  void sync.commitAndPush(props.project.id)
}

function toggleTemplate(event: Event): void {
  if (event.target instanceof HTMLInputElement) {
    commits.setTemplate(props.project.id, event.target.checked)
  }
}

function clearNotice(): void {
  if (draft.value?.notice) draft.value.notice = null
}
</script>

<template>
  <div v-if="draft && isShown" class="commit-form" data-testid="commit-form">
    <label class="template-switch">
      <input
        type="checkbox"
        :checked="draft.template"
        data-testid="commit-template"
        @change="toggleTemplate"
      />
      {{ t('git.commitForm.template') }}
    </label>
    <div v-if="draft.template" class="line">
      <select v-model="draft.type" :aria-label="t('git.commitForm.type')" data-testid="commit-type">
        <option v-for="type in commitTypes" :key="type" :value="type">[{{ type }}]</option>
      </select>
      <input
        v-model="draft.ticket"
        :aria-label="t('git.commitForm.ticket')"
        :placeholder="t('git.commitForm.ticket')"
        autocomplete="off"
        spellcheck="false"
        data-testid="commit-ticket"
        @keydown.enter="commitOnMainKey"
      />
    </div>
    <textarea
      v-model="draft.message"
      :aria-label="t('git.commitForm.messageLabel')"
      :placeholder="t('git.commitForm.message')"
      spellcheck="false"
      data-testid="commit-message"
      @input="clearNotice"
      @keydown.enter="commitOnMainKey"
    />
    <p v-if="isDetached" class="hint">
      {{ t('git.commitForm.detached') }}
    </p>
    <p v-if="partlyStagedHint" class="hint" data-testid="commit-partly-staged">
      {{ partlyStagedHint }}
    </p>
    <CommitFeedback
      :failure="draft.failure"
      :notice="draft.notice"
      @dismiss="commits.dismiss(project.id)"
    />
    <div class="actions">
      <button
        type="button"
        class="commit"
        :disabled="!canCommit"
        :title="hint"
        data-testid="commit-button"
        @click="commit"
      >
        {{ commitLabel }}
      </button>
      <button
        type="button"
        class="commit-push"
        :disabled="!canCommitAndPush"
        :title="pushHint"
        data-testid="commit-push-button"
        @click="commitAndPush"
      >
        {{ pushLabel }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.commit-form {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 8px;
  padding: 8px 12px 4px;
}

.line {
  display: flex;
  gap: 6px;
}

/* The switch for the template: a checkbox with its words, not a field of the form. */
.template-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

.template-switch input {
  flex: none;
  width: auto;
  height: auto;
  margin: 0;
}

select,
input,
textarea {
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 6px;
  color: inherit;
  font: inherit;
}

select,
input {
  height: 30px;
}

select {
  padding: 0 4px;
}

input {
  flex: 1;
  width: 0;
  padding: 0 8px;
}

textarea {
  /* Grows with the message, up to a few lines. */
  field-sizing: content;
  min-height: 52px;
  max-height: 120px;
  padding: 6px 8px;
  resize: none;
}

select:focus-visible,
input:focus-visible,
textarea:focus-visible,
button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

/* The buttons grow with their text and move to a second line when the column is narrow. */
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.commit {
  flex: 1 1 auto;
  min-height: 32px;
  padding: 0 10px;
  background: var(--color-accent);
  border: 0;
  border-radius: 6px;
  color: var(--color-surface);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.commit-push {
  flex: 1.4 1 auto;
  min-height: 32px;
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 6px;
  color: inherit;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.commit:disabled,
.commit-push:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
