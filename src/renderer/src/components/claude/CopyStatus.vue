<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useClaudeStore } from '../../stores/claude'
import { useProjectsStore } from '../../stores/projects'

/**
 * In the status bar: in which copy the editor and the terminal of the project in front are,
 * and whether the session in front works in another one. Nothing if no copy is involved.
 */
const projects = useProjectsStore()
const claude = useClaudeStore()

/** How often the branch is looked up again: claude or a shell can switch it at any time. */
const refreshMs = 3000

const onBranch = (branch: string | null): string =>
  branch === null ? 'auf keinem Zweig' : `Zweig ${branch}`

const shown = computed((): { text: string; own: boolean } | null => {
  const project = projects.active
  const state = project ? claude.stateOf(project.id) : undefined
  if (!state) return null
  const { own, sessions } = state.copies
  const front = state.tabs.find((tab) => tab.id === state.activeId)
  const elsewhere = front ? sessions[front.id] : undefined
  const here = own ? `Kopie „${own.name}“ von ${own.source} · ${onBranch(own.branch)}` : null
  const there =
    front && elsewhere
      ? `„${front.title}“ läuft in Kopie „${elsewhere.name}“ (${elsewhere.branch ?? 'auf keinem Zweig'})`
      : null
  if (here === null && there === null) return null
  const parts = [here ?? 'Projektordner', ...(there ? [there] : [])]
  return { text: `Editor und Terminal: ${parts.join(' · ')}`, own: own !== null }
})

function refresh(): void {
  if (projects.activeId !== null) void claude.refreshCopies(projects.activeId)
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(refresh, refreshMs)
  window.addEventListener('focus', refresh)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  window.removeEventListener('focus', refresh)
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
  padding: 1px 8px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--color-selection);
  color: var(--color-text);
  font-weight: 500;
  text-overflow: ellipsis;
}

/* The window is in a copy: that must not be overlooked. */
.copy--own {
  background: var(--color-accent);
  color: var(--color-surface);
}
</style>
