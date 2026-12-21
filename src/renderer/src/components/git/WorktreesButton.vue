<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type CSSProperties,
} from 'vue'
import { otherWorktrees } from '../../../../shared/git-worktrees'
import { t } from '../../i18n'
import { useGitWorktreesStore } from '../../stores/git-worktrees'
import { useProjectsStore } from '../../stores/projects'
import { everyWhileVisible, refreshOnFocus } from '../../while-visible'

// Loaded when it is first opened, not before the first paint (IDE-186).
const WorktreesWindow = defineAsyncComponent(() => import('./WorktreesWindow.vue'))

/**
 * The button at the foot of the tool rail that opens the window "Zweige und Kopien". The number
 * on it is how many worktrees there are besides the one the project is open in. A project
 * without a Git repository has no button.
 */
const projects = useProjectsStore()
const worktrees = useGitWorktreesStore()

/** How often the list is read again while the window is closed: a worktree can come at any time. */
const refreshMs = 5000

const open = ref(false)
/** Beside the rail, above the status bar; set when the window opens. */
const anchor = ref<CSSProperties>({})

const titlebarGap = 54
const statusbarGap = 34

function toggle(): void {
  if (!open.value) {
    anchor.value = {
      left: 'calc(var(--rail-width) + 8px)',
      // Worked out by the browser, so that a window made lower later does not push it out.
      top: `max(${titlebarGap}px, calc(100vh - ${statusbarGap}px - ${worktrees.windowSize.height}px))`,
    }
  }
  open.value = !open.value
}

const list = computed(() =>
  projects.activeId ? worktrees.worktreesOf(projects.activeId) : null,
)
// A project without a repository has no button and no window. The window must not come back by
// itself when the next project has one. A list that is only not read yet does not count.
const listingKind = computed(() =>
  projects.activeId ? worktrees.stateOf(projects.activeId)?.listing?.kind : undefined,
)
watch(listingKind, (kind) => {
  if (kind !== undefined && kind !== 'worktrees') open.value = false
})
const others = computed(() => (list.value ? otherWorktrees(list.value) : 0))

function refresh(): void {
  if (projects.activeId) void worktrees.refresh(projects.activeId)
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
watch(() => projects.activeId, refresh, { immediate: true })
</script>

<template>
  <button
    v-if="list"
    type="button"
    :aria-label="t('git.worktree.title')"
    :title="t('git.worktree.title')"
    data-testid="toggle-worktrees"
    aria-haspopup="dialog"
    :aria-pressed="open"
    :aria-description="others > 0 ? t('git.worktree.moreCopies', { count: others }) : undefined"
    @click="toggle"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 3v12" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
    <span v-if="others > 0" class="count" data-testid="worktree-count" aria-hidden="true">
      {{ others }}
    </span>
  </button>
  <WorktreesWindow v-if="open && list" :anchor="anchor" @close="open = false" />
</template>

<style scoped>
button {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--control-height-l);
  height: var(--control-height-l);
  border-radius: var(--radius);
  color: var(--color-text-secondary);
}

button:hover {
  background: var(--color-chrome);
}

/* After the hover: same weight, so this one wins while the button is pressed and hovered. */
button[aria-pressed='true'] {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
  color: var(--color-accent);
}

button:focus-visible {
  outline-offset: var(--focus-offset-inset);
}

svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.count {
  position: absolute;
  top: -5px;
  right: -5px;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  min-height: 16px;
  padding: 0 var(--space-1);
  background: var(--color-waiting-mark);
  border: 1px solid var(--color-rail);
  border-radius: 8px;
  color: var(--color-on-accent);
  font-size: var(--font-size-status);
  font-weight: 600;
  line-height: 1;
}
</style>
