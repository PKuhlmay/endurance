<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import type { Project } from '../../../../shared/projects'
import { t } from '../../i18n'
import { isModalOpen } from '../../modal'
import { useGitStore } from '../../stores/git'
import { useProjectsStore } from '../../stores/projects'
import BranchPicker from './BranchPicker.vue'
import { mainKey, otherKey, shortcutAria } from '../../platform'

/**
 * The branch of the project in front, in the status bar. A click, or ⌘⇧B, opens the list of
 * branches to switch to one or to start a new one.
 */
const projects = useProjectsStore()
const git = useGitStore()

const trigger = useTemplateRef<HTMLButtonElement>('trigger')
/** The project whose branches are shown, while the picker is open. */
const picking = ref<Project | null>(null)
const anchor = ref(0)

const status = computed(() => {
  const state = projects.active ? git.stateOf(projects.active.id) : undefined
  return state?.status?.kind === 'repository' ? state.status : null
})

const shortId = (commit: string): string => commit.slice(0, 7)

/** The branch, or the short id of the commit while HEAD is detached. */
const name = computed(() => {
  if (!status.value) return ''
  const { branch, commit } = status.value.head
  return branch ?? shortId(commit ?? '')
})

const hint = computed(() => {
  if (!status.value) return ''
  const { head, upstream } = status.value
  if (head.branch === null) return t('git.branchName.detached', { commit: name.value })
  if (head.commit === null) return t('git.branchName.noCommit', { branch: head.branch })
  if (!upstream) return t('git.branchName.noUpstream', { branch: head.branch })
  if (upstream.ahead === null || upstream.behind === null) {
    return t('git.branchName.upstreamGone', { branch: head.branch, upstream: upstream.name })
  }
  return t('git.branchName.apart', {
    branch: head.branch,
    ahead: upstream.ahead,
    behind: upstream.behind,
    upstream: upstream.name,
  })
})

function open(): void {
  if (!projects.active || !status.value || picking.value) return
  anchor.value = trigger.value?.getBoundingClientRect().left ?? 0
  picking.value = projects.active
}

function onShortcut(event: KeyboardEvent): void {
  if (!mainKey(event) || otherKey(event) || event.altKey || !event.shiftKey) return
  if (event.key.toLowerCase() !== 'b') return
  event.preventDefault()
  if (!isModalOpen()) open()
}
onMounted(() => window.addEventListener('keydown', onShortcut))
onBeforeUnmount(() => window.removeEventListener('keydown', onShortcut))
</script>

<template>
  <button
    v-if="status"
    ref="trigger"
    type="button"
    class="branch-name"
    data-testid="git-branch"
    :title="hint"
    aria-haspopup="dialog"
    :aria-keyshortcuts="shortcutAria('branchPicker')"
    @click="open"
  >
    <svg
      class="icon"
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
      <line x1="6" x2="6" y1="3" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
    {{ name }}
  </button>
  <BranchPicker
    v-if="picking"
    :project="picking"
    :anchor="anchor"
    @close="picking = null"
  />
</template>

<style scoped>
.branch-name {
  flex: none;
  max-width: 280px;
  min-height: var(--control-height-xs);
  margin: 0 -6px;
  padding: 0 var(--space-15);
  overflow: hidden;
  background: none;
  border: 0;
  border-radius: var(--radius-small);
  color: inherit;
  font: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

/* Inline, not flex, so that a long name still ends in an ellipsis. */
.icon {
  margin-right: var(--space-1);
  vertical-align: -2px;
}

.branch-name:hover {
  background: var(--color-selection);
}

.branch-name:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
