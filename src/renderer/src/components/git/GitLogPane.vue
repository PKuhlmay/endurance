<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { headerText, noteText } from '../../git/log-text'
import { show, t } from '../../i18n'
import { useGitStore } from '../../stores/git'
import { useGitLogStore } from '../../stores/git-log'
import { useProjectsStore } from '../../stores/projects'
import EmptyPanel from '../layout/EmptyPanel.vue'
import LogDetail from './LogDetail.vue'
import LogList from './LogList.vue'

/**
 * The "git-log" area: the commits of the branch of the project in front, with those that are
 * not pushed yet marked, and the files of the commit that is chosen.
 */
const projects = useProjectsStore()
const git = useGitStore()
const log = useGitLogStore()

const project = computed(() => projects.active)
const status = computed(() => (project.value ? git.stateOf(project.value.id)?.status : null) ?? null)
const state = computed(() => (project.value ? log.stateOf(project.value.id) : undefined))
const view = computed(() => state.value?.view ?? { kind: 'loading' as const })
const page = computed(() => (view.value.kind === 'commits' ? view.value : null))
const list = useTemplateRef<InstanceType<typeof LogList>>('list')

const header = computed(() => {
  if (page.value) return headerText(page.value.info)
  return view.value.kind === 'empty'
    ? t('git.log.headerEmpty', { branch: view.value.branch ?? t('git.log.noBranch') })
    : ''
})
const headerHint = computed(() => (page.value ? noteText(page.value.info) : ''))
/** The refs of the chosen commit, as the list has them, so that they follow a new tag. */
const chosenRefs = computed(() => {
  const chosen = state.value?.detail?.commit
  return state.value?.commits.find((commit) => commit.id === chosen)?.refs ?? []
})

function retry(): void {
  if (project.value) void log.refresh(project.value.id)
}

function closeDetail(): void {
  if (!project.value) return
  void log.choose(project.value.id, null)
  list.value?.focusChosen()
}

function readMore(): void {
  if (project.value) log.loadMore(project.value.id)
}
</script>

<template>
  <div v-if="project" class="git-log-pane" data-testid="git-log-pane">
    <div class="panel-header panel-header--bar panel-header--compact header">
      <span class="title">{{ t('git.log.title') }}</span>
      <span v-if="header" class="branch" :title="headerHint" data-testid="git-log-header">{{
        header
      }}</span>
    </div>

    <p v-if="status === null" class="hint" role="status">{{ t('git.status.loading') }}</p>
    <p v-else-if="status.kind === 'no-repository'" class="hint">
      {{ t('git.status.noRepository') }} {{ t('git.status.noRepositoryNext') }}
    </p>
    <p v-else-if="status.kind === 'git-missing'" class="hint" role="status">
      {{ t('git.status.gitMissing') }}
    </p>
    <template v-else-if="status.kind === 'error'">
      <p class="hint failure" role="alert">
        {{ t('git.status.error') }}<br />{{ show(status.detail) }}
      </p>
    </template>
    <template v-else-if="state">
      <p v-if="view.kind === 'loading'" class="hint" role="status">{{ t('git.status.loading') }}</p>
      <template v-else-if="view.kind === 'failed'">
        <p class="hint failure" role="alert">
          {{ t('git.log.failed') }}<br />{{ show(view.detail) }}
        </p>
        <button type="button" class="retry" @click="retry">{{ t('git.retry') }}</button>
      </template>
      <p v-else-if="view.kind === 'empty'" class="hint">
        {{
          view.branch === null
            ? t('git.log.noCommits')
            : t('git.log.noCommitsOnBranch', { branch: view.branch })
        }}
      </p>
      <template v-else-if="page">
        <!-- A list of its own per project, so that each starts where it was left. -->
        <LogList
          :key="`list-${project.id}`"
          ref="list"
          :project="project"
          :state="state"
          :commits="state.commits"
          :info="page.info"
          :has-more="page.hasMore"
        />
        <!-- The live regions are always there, only their text comes (IDE-172). -->
        <div role="status">
          <p v-if="state.loadingMore" class="hint">{{ t('git.log.loadingMore') }}</p>
        </div>
        <div role="alert">
          <div v-if="!state.loadingMore && state.moreError" class="hint failure">
            <p>{{ t('git.log.moreFailed') }}<br />{{ show(state.moreError) }}</p>
            <button type="button" class="retry" @click="readMore">{{ t('git.retry') }}</button>
          </div>
        </div>
        <p class="hint note" data-testid="git-log-note">{{ noteText(page.info) }}</p>
        <LogDetail
          v-if="state.detail"
          :key="`detail-${project.id}-${state.detail.commit}`"
          :project="project"
          :detail="state.detail"
          :refs="chosenRefs"
          @close="closeDetail"
        />
      </template>
    </template>
  </div>
  <EmptyPanel
    v-else
    :title="t('git.log.title')"
    header="compact-bar"
    :hint="t('git.log.noProject')"
  />
</template>

<style scoped>
.git-log-pane {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
}

.header {
  justify-content: space-between;
  gap: var(--space-3);
}

.title {
  flex: none;
}

.branch {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint {
  flex: none;
  margin: 0;
  padding: var(--space-1) var(--space-3);
  color: var(--color-text-muted);
}

.note {
  padding: var(--space-15) var(--space-3) var(--space-1) 31px;
  font-size: var(--font-size-small);
}

.failure {
  color: var(--color-error);
  font-size: var(--font-size-small);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.failure p {
  margin: 0;
}

.retry {
  flex: none;
  align-self: flex-start;
  margin: 0 var(--space-3) var(--space-1);
  padding: var(--space-1) 10px;
  background: none;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.retry:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}
</style>
