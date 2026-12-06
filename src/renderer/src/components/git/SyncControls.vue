<script setup lang="ts">
import { computed } from 'vue'
import { useGitStore } from '../../stores/git'
import { useGitSyncStore } from '../../stores/git-sync'
import { useProjectsStore } from '../../stores/projects'
import { syncChips } from '../../git/sync-chips'
import SyncMessage from './SyncMessage.vue'

/**
 * Push and pull of the project in front, in the status bar, with how far the branch is ahead of
 * and behind its counterpart on the server. The store starts with the window, which is where
 * the quiet fetch belongs; it keeps "behind" up to date.
 */
const projects = useProjectsStore()
const git = useGitStore()
const sync = useGitSyncStore()

const project = computed(() => projects.active)
const repository = computed(() => {
  const status = project.value ? git.stateOf(project.value.id)?.status : undefined
  return status?.kind === 'repository' && status.head.branch !== null ? status : null
})
const state = computed(() => (project.value ? sync.stateOf(project.value.id) : undefined))
const upstream = computed(() => repository.value?.upstream ?? null)

const canPush = computed(() => (project.value ? sync.canSync(project.value.id) : false))
const canPull = computed(() => (project.value ? sync.canPull(project.value.id) : false))

/** A branch the server does not have yet is created there, which is what its chip says. */
const creates = computed(() => (project.value ? sync.createsOnServer(project.value.id) : false))

const chips = computed(() =>
  syncChips({
    ahead: upstream.value?.ahead,
    behind: upstream.value?.behind,
    creates: creates.value,
    running: state.value?.running ?? null,
  }),
)

const pullHint = computed(() => {
  const behind = upstream.value?.behind
  if (!upstream.value) return 'Pull: Dieser Zweig hat kein Gegenstück auf dem Server'
  if (behind === null || behind === undefined) return `Pull: ${upstream.value.name} gibt es nicht mehr`
  return `Pull: ${behind === 0 ? 'nichts' : behind === 1 ? '1 Commit' : `${behind} Commits`} von ${upstream.value.name} zu holen`
})
const pushHint = computed(() => {
  const ahead = upstream.value?.ahead
  if (!upstream.value) {
    return 'Auf dem Server anlegen: Dieser Zweig hat noch kein Gegenstück dort. Er wird gepusht und folgt danach dem Zweig auf dem Server'
  }
  if (ahead === null || ahead === undefined) return `Push: ${upstream.value.name} gibt es nicht mehr`
  return `Push: ${ahead === 0 ? 'nichts' : ahead === 1 ? '1 Commit' : `${ahead} Commits`} nach ${upstream.value.name} zu senden`
})

function pull(): void {
  if (project.value) void sync.pull(project.value.id)
}
function push(): void {
  if (project.value) void sync.push(project.value.id)
}
function dismiss(): void {
  if (project.value) sync.dismiss(project.value.id)
}
</script>

<template>
  <span v-if="repository" class="sync" role="group" aria-label="Pull und Push" data-testid="git-sync">
    <button
      v-for="chip in chips"
      :key="chip.kind"
      type="button"
      class="chip"
      :class="`chip--${chip.kind}`"
      :disabled="chip.action === 'pull' ? !canPull : !canPush"
      :title="chip.action === 'pull' ? pullHint : pushHint"
      :aria-label="chip.action === 'pull' ? pullHint : pushHint"
      :aria-busy="state?.running === chip.action"
      :data-testid="chip.action === 'pull' ? 'git-pull' : 'git-push'"
      @click="chip.action === 'pull' ? pull() : push()"
    >
      <svg
        class="icon"
        :class="{ 'icon--spin': chip.icon === 'refresh' }"
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <template v-if="chip.icon === 'down'">
          <path d="M12 17V3" />
          <path d="m6 11 6 6 6-6" />
          <path d="M19 21H5" />
        </template>
        <template v-else-if="chip.icon === 'up'">
          <path d="m18 9-6-6-6 6" />
          <path d="M12 3v14" />
          <path d="M5 21h14" />
        </template>
        <template v-else-if="chip.icon === 'cloud'">
          <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
          <path d="M12 11v5" />
          <path d="M9.5 13.5h5" />
        </template>
        <template v-else-if="chip.icon === 'check'">
          <path d="M20 6 9 17l-5-5" />
        </template>
        <template v-else>
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M8 16H3v5" />
        </template>
      </svg>
      {{ chip.text }}
    </button>
  </span>
  <SyncMessage :failure="state?.failure ?? null" :notice="state?.notice ?? null" @dismiss="dismiss" />
</template>

<style scoped>
.sync {
  display: flex;
  flex: none;
  gap: 4px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 18px;
  padding: 0 7px;
  border: 0;
  border-radius: 9px;
  font: inherit;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

/* Pull: something to fetch. */
.chip--pull {
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

/* Push, and creating the branch on the server: something to send. */
.chip--push,
.chip--create {
  background: var(--color-jira-progress-surface);
  color: var(--color-jira-progress);
}

/* Nothing to do: plain, and it still pulls. */
.chip--synced {
  background: none;
  color: var(--color-working);
}

.chip:hover:not(:disabled) {
  filter: brightness(0.96);
}

.chip--synced:hover:not(:disabled) {
  background: var(--color-selection);
  filter: none;
}

.chip:disabled {
  opacity: 0.5;
  cursor: default;
}

.chip:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.icon {
  flex: none;
}

.icon--spin {
  animation: sync-spin 1s linear infinite;
}

@keyframes sync-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .icon--spin {
    animation: none;
  }
}
</style>
