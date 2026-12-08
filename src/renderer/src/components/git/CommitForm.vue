<script setup lang="ts">
import { computed } from 'vue'
import { commitTypes } from '../../../../shared/git-commit'
import type { Project } from '../../../../shared/projects'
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
  if (draft.value.committing) return 'Der Commit läuft …'
  if (syncState.value?.running) return 'Ein Push oder Pull läuft noch.'
  if (git.checkedChanges(props.project.id).length === 0) return 'Wähle mindestens eine Datei aus.'
  if (draft.value.message.trim() === '') return 'Schreib eine Nachricht.'
  return ''
})
/** A branch the server does not have yet is created there by the push. */
const creates = computed(() => sync.createsOnServer(props.project.id))
const pushHint = computed(() => {
  if (hint.value !== '') return hint.value
  if (repository.value?.head.branch === null) return 'Kein Zweig ausgecheckt: Es gibt nichts zu pushen.'
  if (creates.value) return 'Committet und legt den Zweig danach auf dem Server an.'
  return ''
})
/** Both halves of "Commit und Push" show where it is. */
const pushLabel = computed(() => {
  if (syncState.value?.running === 'push' && syncState.value.afterCommit) {
    return creates.value ? 'Legt an …' : 'Pusht …'
  }
  if (draft.value?.committing && syncState.value?.afterCommit) return 'Committet …'
  return creates.value ? 'Commit und anlegen' : 'Commit und Push'
})
const commitLabel = computed(() =>
  draft.value?.committing && !syncState.value?.afterCommit ? 'Committet …' : 'Commit',
)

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

function clearNotice(): void {
  if (draft.value?.notice) draft.value.notice = null
}
</script>

<template>
  <div v-if="draft && isShown" class="commit-form" data-testid="commit-form">
    <div class="line">
      <select v-model="draft.type" aria-label="Commit-Typ" data-testid="commit-type">
        <option v-for="type in commitTypes" :key="type" :value="type">[{{ type }}]</option>
      </select>
      <input
        v-model="draft.ticket"
        aria-label="Ticket"
        placeholder="Ticket"
        autocomplete="off"
        spellcheck="false"
        data-testid="commit-ticket"
        @keydown.enter="commitOnMainKey"
      />
    </div>
    <textarea
      v-model="draft.message"
      aria-label="Commit-Nachricht"
      placeholder="Nachricht"
      spellcheck="false"
      data-testid="commit-message"
      @input="clearNotice"
      @keydown.enter="commitOnMainKey"
    />
    <p v-if="isDetached" class="hint">
      Kein Zweig ausgecheckt: Der Commit gehört zu keinem Zweig.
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

.actions {
  display: flex;
  gap: 6px;
}

.commit {
  flex: 1;
  height: 32px;
  background: var(--color-accent);
  border: 0;
  border-radius: 6px;
  color: var(--color-surface);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.commit-push {
  flex: 1.4;
  height: 32px;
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
