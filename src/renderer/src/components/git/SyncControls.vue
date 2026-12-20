<script setup lang="ts">
import { computed, watch } from 'vue'
import { announce } from '../../a11y/announcer'
import { keepFocus } from '../../a11y/focus'
import { locale, t } from '../../i18n'
import { useGitStore } from '../../stores/git'
import { useGitSyncStore } from '../../stores/git-sync'
import { useProjectsStore } from '../../stores/projects'
import { syncChips, type SyncChip } from '../../git/sync-chips'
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
    fetchFailed: state.value?.fetchFailed ?? false,
  }),
)

/** When the branch was last compared with the server, as the tooltip says it. */
const lastSyncText = computed(() => {
  const at = state.value?.lastSyncAt
  if (at === null || at === undefined) return t('git.sync.neverSynced')
  const time = new Intl.DateTimeFormat(locale.value, { timeStyle: 'short' }).format(at)
  return t('git.sync.lastSync', { time })
})

/** The tooltip and the description of a chip: what a click does, and how current the count is. */
function chipHint(chip: SyncChip): string {
  const parts = [`${chip.action === 'pull' ? pullHint.value : pushHint.value}.`]
  if (chip.kind === 'unsure') parts.push(t('git.sync.fetchFailed'))
  parts.push(lastSyncText.value)
  if (chip.kind === 'synced' || chip.kind === 'unsure') parts.push(t('git.sync.clickPulls'))
  return parts.join(' ')
}

const isRunning = computed(() => state.value?.running ?? null)
const runningName = computed(() =>
  isRunning.value === 'push' ? t('git.sync.push') : t('git.sync.pull'),
)

function cancel(): void {
  if (project.value) void sync.cancel(project.value.id)
}

// Said once when a push or pull starts. The result comes with the message (IDE-172).
watch(isRunning, (running) => {
  if (running) announce(t('git.sync.runningAnnounce', { name: runningName.value }))
})

// The cancel button is there while it runs. If it has the focus when it goes, the chip gets it.
watch(
  isRunning,
  (running) => {
    if (running !== null) return
    if (document.activeElement?.closest('[data-testid="git-sync-cancel"]')) {
      keepFocus(() =>
        document.querySelector<HTMLElement>('[data-testid="git-pull"], [data-testid="git-push"]'),
      )
    }
  },
  { flush: 'pre' },
)

const pullHint = computed(() => {
  const behind = upstream.value?.behind
  if (!upstream.value) return t('git.sync.pullNoUpstream')
  const { name } = upstream.value
  if (behind === null || behind === undefined) return t('git.sync.pullGone', { upstream: name })
  if (behind === 0) return t('git.sync.pullNothing', { upstream: name })
  return t('git.sync.pullCommits', { count: behind, upstream: name })
})
const pushHint = computed(() => {
  const ahead = upstream.value?.ahead
  if (!upstream.value) return t('git.sync.pushNoUpstream')
  const { name } = upstream.value
  if (ahead === null || ahead === undefined) return t('git.sync.pushGone', { upstream: name })
  if (ahead === 0) return t('git.sync.pushNothing', { upstream: name })
  return t('git.sync.pushCommits', { count: ahead, upstream: name })
})

// The chips are aria-disabled, not disabled: the one that has the focus when its action starts
// keeps it (IDE-171).
function pull(): void {
  if (project.value && canPull.value) void sync.pull(project.value.id)
}
function push(): void {
  if (project.value && canPush.value) void sync.push(project.value.id)
}
function dismiss(): void {
  if (project.value) sync.dismiss(project.value.id)
}
</script>

<template>
  <span v-if="repository" class="sync" role="group" :aria-label="t('git.sync.group')" data-testid="git-sync">
    <button
      v-for="chip in chips"
      :key="chip.kind"
      type="button"
      class="chip"
      :class="`chip--${chip.kind}`"
      :aria-disabled="(chip.action === 'pull' ? !canPull : !canPush) ? true : undefined"
      :title="chipHint(chip)"
      :aria-label="`${chip.text}. ${chipHint(chip)}`"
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
    <button
      v-if="isRunning"
      type="button"
      class="chip chip--cancel"
      :aria-label="t('git.sync.cancelLabel', { name: runningName })"
      data-testid="git-sync-cancel"
      @click="cancel"
    >
      {{ t('git.sync.cancel') }}
    </button>
  </span>
  <SyncMessage :failure="state?.failure ?? null" :notice="state?.notice ?? null" @dismiss="dismiss" />
</template>

<style scoped>
.sync {
  display: flex;
  flex: none;
  gap: var(--space-1);
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 18px;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-large);
  font: inherit;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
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
  background: var(--color-info-surface);
  color: var(--color-info);
}

/* Nothing to do: plain, and it still pulls. */
.chip--synced {
  background: none;
  color: var(--color-success);
}

/* The hover is a line in the colour of the text: it shows on the dark surfaces as well. */
.chip:hover:not(:disabled) {
  box-shadow: inset 0 0 0 1px currentcolor;
}

.chip--synced:hover:not(:disabled) {
  background: var(--color-selection);
}

.chip:disabled,
.chip[aria-disabled='true'] {
  opacity: 0.5;
  cursor: default;
}

/* The state after a fetch that failed: a count may be out of date. Like "something to fetch". */
.chip--unsure {
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

/* Ends the running push or pull; plain, like the one that is in sync. */
.chip--cancel {
  background: none;
  color: var(--color-text-secondary);
}

.chip--cancel:hover {
  background: var(--color-selection);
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
