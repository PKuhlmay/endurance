<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { isCheckable } from '../../../../shared/git'
import { useChangeFolders } from '../../git/use-change-folders'
import { show, t } from '../../i18n'
import { useGitStore } from '../../stores/git'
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

function retry(): void {
  if (project.value) void git.refresh(project.value.id)
}
</script>

<template>
  <div v-if="project" class="changes-pane" data-testid="changes-pane">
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

    <div v-if="state?.error" class="failure" role="alert">
      <p>{{ state.error }}</p>
      <button type="button" :aria-label="t('git.dismiss')" @click="git.dismissError(project.id)">
        ×
      </button>
    </div>

    <p v-if="status === null" class="hint" role="status">{{ t('git.status.loading') }}</p>
    <p v-else-if="status.kind === 'no-repository'" class="hint">{{ t('git.status.noRepository') }}</p>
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
  padding-bottom: 8px;
}

.header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 10px 12px 6px;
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
  padding: 0 12px 4px;
  color: var(--color-text-muted);
}

.failure {
  display: flex;
  flex: 0 1 auto;
  align-items: flex-start;
  gap: 8px;
  min-height: 36px;
  max-height: 120px;
  padding: 0 12px 6px;
  overflow: auto;
  color: var(--color-error);
  font-size: var(--font-size-small);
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
  padding: 0 6px;
  background: none;
  border: 0;
  border-radius: 5px;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.retry {
  flex: none;
  align-self: flex-start;
  margin: 0 12px;
  padding: 3px 10px;
  border: 1px solid var(--color-line-strong);
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}
</style>
