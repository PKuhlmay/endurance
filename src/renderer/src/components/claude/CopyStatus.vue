<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { t } from '../../i18n'
import { useClaudeStore } from '../../stores/claude'
import { useProjectsStore } from '../../stores/projects'
import { everyWhileVisible, refreshOnFocus } from '../../while-visible'

/**
 * In the status bar: in which copy the editor and the terminal of the project in front are,
 * and whether the session in front works in another one. Nothing if no copy is involved.
 */
const projects = useProjectsStore()
const claude = useClaudeStore()

/** How often the branch is looked up again: claude or a shell can switch it at any time. */
const refreshMs = 3000

const onBranch = (branch: string | null): string =>
  branch === null ? t('claude.branch.none') : t('claude.branch.on', { branch })

const shown = computed((): { text: string; own: boolean } | null => {
  const project = projects.active
  const state = project ? claude.stateOf(project.id) : undefined
  if (!state) return null
  const { own, sessions } = state.copies
  const front = state.tabs.find((tab) => tab.id === state.activeId)
  const elsewhere = front ? sessions[front.id] : undefined
  const here = own
    ? t('claude.copyStatus.here', {
        name: own.name,
        source: own.source,
        branch: onBranch(own.branch),
      })
    : null
  const there =
    front && elsewhere
      ? t('claude.copyStatus.there', {
          title: front.title,
          name: elsewhere.name,
          branch: elsewhere.branch ?? t('claude.branch.none'),
        })
      : null
  if (here === null && there === null) return null
  const parts = [here ?? t('claude.copyStatus.projectFolder'), ...(there ? [there] : [])]
  return { text: t('claude.copyStatus.line', { parts: parts.join(' · ') }), own: own !== null }
})

function refresh(): void {
  if (projects.activeId !== null) void claude.refreshCopies(projects.activeId)
}

let stopTimer: (() => void) | undefined
let stopFocus: (() => void) | undefined
onMounted(() => {
  stopTimer = everyWhileVisible(refresh, refreshMs)
  stopFocus = refreshOnFocus(refresh)
})
onBeforeUnmount(() => {
  stopTimer?.()
  stopFocus?.()
})
</script>

<template>
  <span
    v-if="shown"
    class="copy"
    :class="{ 'copy--own': shown.own }"
    data-testid="copy-status"
    :title="shown.text"
    >{{ shown.text }}</span
  >
</template>

<style scoped>
.copy {
  min-width: 0;
  padding: 1px var(--space-2);
  overflow: hidden;
  border-radius: var(--radius-small);
  background: var(--color-selection);
  color: var(--color-text);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The window is in a copy: that must not be overlooked. */
.copy--own {
  background: var(--color-accent);
  color: var(--color-on-accent);
}
</style>
