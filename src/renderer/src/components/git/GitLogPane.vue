<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useSaidText } from '../../a11y/say-text'
import { headerText, noteText } from '../../git/log-text'
import { show, t } from '../../i18n'
import { useGitStore } from '../../stores/git'
import { useGitLogStore } from '../../stores/git-log'
import { useProjectsStore } from '../../stores/projects'
import AppNotice from '../app/AppNotice.vue'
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
// The lines of these states are said through the announcer, not by a role (IDE-172).
useSaidText(() =>
  !project.value
    ? null
    : status.value === null || (status.value.kind === 'repository' && view.value.kind === 'loading')
      ? t('git.status.loading')
      : status.value.kind === 'git-missing'
        ? t('git.status.gitMissing')
        : null,
)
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

    <p v-if="status === null" class="hint">{{ t('git.status.loading') }}</p>
    <p v-else-if="status.kind === 'no-repository'" class="hint">
      {{ t('git.status.noRepository') }} {{ t('git.status.noRepositoryNext') }}
    </p>
    <p v-else-if="status.kind === 'git-missing'" class="hint">
      {{ t('git.status.gitMissing') }}
    </p>
    <AppNotice
      v-else-if="status.kind === 'error'"
      :text="t('git.status.error')"
      :details="show(status.detail)"
      kind="error"
      :dismissible="false"
      data-testid="git-log-status-error"
    />
    <template v-else-if="state">
      <p v-if="view.kind === 'loading'" class="hint">{{ t('git.status.loading') }}</p>
      <AppNotice
        v-else-if="view.kind === 'failed'"
        :text="t('git.log.failed')"
        :details="show(view.detail)"
        kind="error"
        :dismissible="false"
        data-testid="git-log-failed"
      >
        <button type="button" class="button" @click="retry">{{ t('git.retry') }}</button>
      </AppNotice>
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
        <!-- Always there, only its text comes (IDE-172). -->
        <div role="status">
          <p v-if="state.loadingMore" class="hint">{{ t('git.log.loadingMore') }}</p>
        </div>
        <AppNotice
          v-if="!state.loadingMore && state.moreError"
          :text="t('git.log.moreFailed')"
          :details="show(state.moreError)"
          kind="error"
          :dismissible="false"
          data-testid="git-log-more-failed"
        >
          <button type="button" class="button" @click="readMore">{{ t('git.retry') }}</button>
        </AppNotice>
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

/* Starts where the rows do (the list's padding), like the other lines under the list. */
.note {
  padding-top: var(--space-15);
  font-size: var(--font-size-small);
}
</style>
