<script setup lang="ts">
import { computed, ref, useTemplateRef, watchEffect } from 'vue'
import { isCheckable } from '../../../../shared/git'
import { keepFocusInChanges } from '../../git/changes-focus'
import { useChangeFolders } from '../../git/use-change-folders'
import { show, t } from '../../i18n'
import { useGitStore } from '../../stores/git'
import { activityName, useGitConflictsStore } from '../../stores/git-conflicts'
import { useProjectsStore } from '../../stores/projects'
import FoldButtons from '../files/FoldButtons.vue'
import ChangeList from './ChangeList.vue'
import CommitForm from './CommitForm.vue'

/** The "Änderungen" area: the changed files of the project in front. */
const projects = useProjectsStore()
const git = useGitStore()

const project = computed(() => projects.active)
const state = computed(() => (project.value ? git.stateOf(project.value.id) : undefined))
const status = computed(() => state.value?.status ?? null)
const repository = computed(() => (status.value?.kind === 'repository' ? status.value : null))
const changes = computed(() => repository.value?.changes ?? [])

const checkable = computed(() => changes.value.filter(isCheckable))
const checkedCount = computed(() => {
  const id = project.value?.id
  return id ? checkable.value.filter((change) => git.isChecked(id, change)).length : 0
})
const allChecked = computed(
  () => checkable.value.length > 0 && checkedCount.value === checkable.value.length,
)

/** "3 von 5 Dateien": what goes into the commit, not only what there is. A cut off list has no such count. */
const countText = computed(() => {
  const total = repository.value?.total ?? 0
  if (total > changes.value.length || checkable.value.length === 0) {
    return t('git.changes.fileCount', { count: total })
  }
  return t('git.changes.selected', { checked: checkedCount.value, count: checkable.value.length })
})

const fold = useChangeFolders(project, changes)

const all = ref<HTMLInputElement | null>(null)
watchEffect(
  () => {
    if (all.value) all.value.indeterminate = checkedCount.value > 0 && !allChecked.value
  },
  { flush: 'post' },
)

function toggleAll(event: Event): void {
  if (project.value && event.target instanceof HTMLInputElement) {
    git.setAllChecked(project.value.id, event.target.checked)
  }
}

const conflicts = useGitConflictsStore()
const conflictState = computed(() => (project.value ? conflicts.stateOf(project.value.id) : undefined))
const activity = computed(() => conflictState.value?.activity ?? null)
const activityWord = computed(() => (activity.value ? activityName(activity.value) : ''))

const pane = useTemplateRef<HTMLElement>('pane')

async function abortActivity(): Promise<void> {
  if (!project.value || conflictState.value?.busy) return
  // The button goes with what it ends.
  await conflicts.abort(project.value.id)
  keepFocusInChanges(pane.value)
}

/** The button goes with the message. */
function dismissError(): void {
  if (!project.value) return
  git.dismissError(project.value.id)
  keepFocusInChanges(pane.value)
}

function retry(): void {
  if (project.value) void git.refresh(project.value.id)
}
</script>

<template>
  <!-- `tabindex`: it takes the focus when everything in it that could is gone. -->
  <div v-if="project" ref="pane" class="changes-pane" tabindex="-1" data-testid="changes-pane">
    <div class="header">
      <input
        v-if="changes.length > 0"
        ref="all"
        type="checkbox"
        :aria-label="t('git.changes.selectAll')"
        :checked="allChecked"
        :disabled="checkable.length === 0"
        @change="toggleAll"
      />
      <span class="title">{{ t('git.changes.title') }}</span>
      <span v-if="repository && repository.total > 0" class="count" data-testid="git-file-count">{{
        countText
      }}</span>
      <FoldButtons
        v-if="changes.length > 0"
        :can-expand="fold.canExpand.value"
        :can-collapse="fold.canCollapse.value"
        @expand="fold.expandAll"
        @collapse="fold.collapseAll"
      />
    </div>

    <!-- Always there, so that a screen reader has the region before the text comes (IDE-172). No
         `role`: an alert that is empty would count as a message, see LiveRegions.vue. -->
    <div aria-live="assertive" aria-atomic="true" data-testid="git-changes-error">
      <div v-if="state?.error" class="failure">
        <p>{{ state.error }}</p>
        <button type="button" :aria-label="t('git.dismiss')" @click="dismissError">×</button>
      </div>
    </div>

    <!-- A merge, rebase or the like that is not finished: where its conflicts are solved from. -->
    <div
      v-if="activity"
      class="activity"
      role="group"
      :aria-label="t('git.conflicts.banner', { what: activityWord })"
      data-testid="git-activity"
    >
      <p>{{ t('git.conflicts.banner', { what: activityWord }) }}</p>
      <button
        type="button"
        class="activity-abort"
        :aria-disabled="conflictState?.busy ? true : undefined"
        data-testid="git-abort-activity"
        @click="abortActivity"
      >
        {{ t('git.main.conflict.abort.confirm', { what: activityWord }) }}
      </button>
    </div>

    <p v-if="status === null" class="hint" role="status">{{ t('git.status.loading') }}</p>
    <p v-else-if="status.kind === 'no-repository'" class="hint">
      {{ t('git.status.noRepository') }} {{ t('git.status.noRepositoryNext') }}
    </p>
    <p v-else-if="status.kind === 'git-missing'" class="hint" role="status">
      {{ t('git.status.gitMissing') }}
    </p>
    <template v-else-if="status.kind === 'error'">
      <div class="failure" role="alert">
        <p>{{ t('git.status.error') }}<br />{{ show(status.detail) }}</p>
      </div>
      <button type="button" class="retry" @click="retry">{{ t('git.retry') }}</button>
    </template>
    <template v-else>
      <p v-if="changes.length === 0" class="hint">{{ t('git.changes.empty') }}</p>
      <!-- A list of its own per project, so that each starts at the top with its own focus. -->
      <ChangeList v-else :key="`list-${project.id}`" :project="project" :changes="changes" />
      <p v-if="status.total > changes.length" class="hint">
        {{ t('git.changes.truncated', { count: changes.length }) }}
      </p>
      <CommitForm :key="`commit-${project.id}`" :project="project" />
    </template>
  </div>
</template>

<style scoped>
.changes-pane {
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  min-height: 0;
  padding-bottom: var(--space-2);
}

.changes-pane:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.header {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  padding: 10px var(--space-3) var(--space-15);
  user-select: none;
}

.header input {
  flex: none;
  margin: 0;
  accent-color: var(--color-accent);
}

.title {
  flex: 1;
  font-weight: 600;
}

.count {
  color: var(--color-text-muted);
}

.hint {
  flex: none;
  margin: 0;
  padding: 0 var(--space-3) var(--space-1);
  color: var(--color-text-muted);
}

.failure {
  display: flex;
  flex: 0 1 auto;
  align-items: flex-start;
  gap: var(--space-2);
  min-height: 36px;
  max-height: 120px;
  padding: 0 var(--space-3) var(--space-15);
  overflow: auto;
  color: var(--color-error);
  font-size: var(--font-size-small);
}

/* A merge or rebase that is not finished, and the way out of it. */
.activity {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 0 12px 6px;
  font-size: var(--font-size-small);
}

.activity p {
  flex: 1 1 auto;
  margin: 0;
}

.activity-abort {
  flex: none;
  padding: 3px 10px;
  border: 1px solid var(--color-line-strong);
}

.activity-abort[aria-disabled='true'] {
  opacity: 0.5;
  cursor: default;
}

/* git's own messages have line breaks, and long paths. */
.failure p {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

button {
  padding: 0 var(--space-15);
  background: none;
  border: 0;
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.retry {
  flex: none;
  align-self: flex-start;
  margin: 0 var(--space-3);
  padding: var(--space-1) 10px;
  border: 1px solid var(--color-line-strong);
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}
</style>
