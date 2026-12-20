<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from 'vue'
import { announce } from '../../a11y/announcer'
import { keepFocus } from '../../a11y/focus'
import { keepFocusInChanges } from '../../git/changes-focus'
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
// The fields write through the store's actions: the draft is read only here (IDE-197).
const commitType = computed({
  get: () => draft.value?.type ?? 'FEATURE',
  set: (value) => commits.setType(props.project.id, value),
})
const ticket = computed({
  get: () => draft.value?.ticket ?? '',
  set: (value) => commits.setTicket(props.project.id, value),
})
const message = computed({
  get: () => draft.value?.message ?? '',
  set: (value) => commits.setMessage(props.project.id, value),
})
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
const ids = { type: useId(), ticket: useId(), message: useId(), reason: useId() }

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
/**
 * Why a button does nothing, or what "Commit und Push" will do: as text beside the buttons, not
 * as a tooltip, which neither the keyboard nor a screen reader gets (IDE-173).
 */
const reason = computed(() => (canCommit.value ? pushHint.value : hint.value))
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

const form = useTemplateRef<HTMLElement>('form')
const messageField = useTemplateRef<HTMLElement>('messageField')

/** Runs a commit. The form can be gone after it, with the button that had the focus. */
async function runCommit(task: (projectId: string) => Promise<unknown>): Promise<void> {
  const inside = form.value
  await task(props.project.id)
  keepFocusInChanges(inside)
}

function commit(): void {
  // The shortcut gets here too, with the button inactive: the store then says what is missing.
  if (syncState.value?.running) return
  void runCommit(commits.commit)
}

/** An inactive button (`aria-disabled`) does nothing; its reason is in the text beside it. */
function onCommitClick(): void {
  if (canCommit.value) commit()
}

function onCommitAndPushClick(): void {
  if (!canCommitAndPush.value) return
  void runCommit(sync.commitAndPush)
}

function dismiss(): void {
  const inside = form.value
  commits.dismiss(props.project.id)
  keepFocus(() => messageField.value)
  // Without changes the form goes with the message.
  keepFocusInChanges(inside)
}

// Said once when it starts, not with every key (IDE-172). The result is in the live region.
watch(
  () => draft.value?.committing === true,
  (committing) => {
    if (committing) announce(t('git.commitForm.committing'))
  },
)

function toggleTemplate(event: Event): void {
  if (event.target instanceof HTMLInputElement) {
    commits.setTemplate(props.project.id, event.target.checked)
  }
}

function clearNotice(): void {
  if (draft.value?.notice) commits.setNotice(props.project.id, null)
}
</script>

<template>
  <!--
    Always there with a draft: the live regions in it (the result of a commit) have to be in the
    page before their text comes. Without anything to show it takes no room.
  -->
  <div
    v-if="draft"
    ref="form"
    class="commit-form"
    :class="{ 'commit-form--idle': !isShown }"
    :data-testid="isShown ? 'commit-form' : undefined"
  >
    <template v-if="isShown">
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
        <div class="field field--type">
          <label :for="ids.type">{{ t('git.commitForm.type') }}</label>
          <select :id="ids.type" v-model="commitType" data-testid="commit-type">
            <option v-for="type in commitTypes" :key="type" :value="type">[{{ type }}]</option>
          </select>
        </div>
        <div class="field">
          <label :for="ids.ticket">{{ t('git.commitForm.ticket') }}</label>
          <input
            :id="ids.ticket"
            v-model="ticket"
            autocomplete="off"
            spellcheck="false"
            data-testid="commit-ticket"
            @keydown.enter="commitOnMainKey"
          />
        </div>
      </div>
      <div class="field">
        <label :for="ids.message">{{ t('git.commitForm.messageLabel') }}</label>
        <textarea
          :id="ids.message"
          ref="messageField"
          v-model="message"
          :placeholder="t('git.commitForm.message')"
          spellcheck="false"
          data-testid="commit-message"
          @input="clearNotice"
          @keydown.enter="commitOnMainKey"
        />
      </div>
      <p v-if="isDetached" class="hint">
        {{ t('git.commitForm.detached') }}
      </p>
      <p v-if="partlyStagedHint" class="hint" data-testid="commit-partly-staged">
        {{ partlyStagedHint }}
      </p>
    </template>
    <CommitFeedback :failure="draft.failure" :notice="draft.notice" @dismiss="dismiss" />
    <template v-if="isShown">
      <p v-if="reason" :id="ids.reason" class="hint" data-testid="commit-reason">{{ reason }}</p>
      <div class="actions">
        <!-- `aria-disabled`, not `disabled`: a button that is inactive keeps the focus (IDE-171). -->
        <button
          type="button"
          class="commit"
          :aria-disabled="canCommit ? undefined : true"
          :aria-describedby="reason ? ids.reason : undefined"
          data-testid="commit-button"
          @click="onCommitClick"
        >
          {{ commitLabel }}
        </button>
        <button
          type="button"
          class="commit-push"
          :aria-disabled="canCommitAndPush ? undefined : true"
          :aria-describedby="reason ? ids.reason : undefined"
          data-testid="commit-push-button"
          @click="onCommitAndPushClick"
        >
          {{ pushLabel }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.commit-form {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3) var(--space-1);
}

.line {
  display: flex;
  gap: var(--space-15);
}

/* Nothing to show but the live regions: no padding, no gap. */
.commit-form--idle {
  gap: 0;
  padding: 0;
}

/* A field with its visible label above it. */
.field {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.field--type {
  flex: none;
}

.field label {
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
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
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
}

select,
input {
  min-height: 30px;
}

select {
  padding: 0 var(--space-1);
}

input {
  flex: 1;
  width: 0;
  padding: 0 var(--space-2);
}

textarea {
  /* Grows with the message, up to a few lines. */
  field-sizing: content;
  min-height: 52px;
  max-height: 120px;
  padding: var(--space-15) var(--space-2);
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
  gap: var(--space-15);
}

.commit {
  flex: 1 1 auto;
  min-height: var(--control-height-l);
  padding: 0 10px;
  background: var(--color-accent);
  border: 0;
  border-radius: var(--radius);
  color: var(--color-on-accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.commit-push {
  flex: 1.4 1 auto;
  min-height: var(--control-height-l);
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.commit[aria-disabled='true'],
.commit-push[aria-disabled='true'] {
  opacity: 0.5;
  cursor: default;
}
</style>
