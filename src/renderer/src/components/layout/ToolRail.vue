<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '../../i18n'
import { isModalOpen } from '../../modal'
import WorktreesButton from '../git/WorktreesButton.vue'
import { useLayoutStore } from '../../stores/layout'
import { useProjectsStore } from '../../stores/projects'
import { useSearchStore } from '../../stores/search'
import { mainKey, otherKey, shortcutAria, shortcutKeys } from '../../platform'

// Loaded when it is first opened, not before the first paint (IDE-186).
const JiraWindow = defineAsyncComponent(() => import('../jira/JiraWindow.vue'))

/** Chooses what the left column shows, for the project in front. ⇧⌘F goes to the search. */
const projects = useProjectsStore()
const search = useSearchStore()
const layout = useLayoutStore()

/** The Jira window floats over the workbench, right of the rail. */
const jiraOpen = ref(false)
const jiraAnchor = { left: 'calc(var(--rail-width) + 8px)', top: 'calc(var(--titlebar-height) + 8px)' }

const view = computed(() =>
  projects.active ? search.stateOf(projects.active.id)?.view : undefined,
)

/** The four views exclude each other: the one that is shown is current, none of them is "pressed". */
const current = (name: 'files' | 'search' | 'usages' | 'problems'): 'true' | undefined =>
  view.value === name ? 'true' : undefined

function showFiles(): void {
  if (projects.active) search.showView(projects.active.id, 'files')
}
function showSearch(): void {
  if (projects.active) search.showSearch(projects.active.id)
}
function showUsages(): void {
  if (projects.active) search.showView(projects.active.id, 'usages')
}
function showProblems(): void {
  if (projects.active) search.showView(projects.active.id, 'problems')
}

function onShortcut(event: KeyboardEvent): void {
  if (!mainKey(event) || !event.shiftKey || otherKey(event) || event.altKey) return
  if (event.key.toLowerCase() !== 'f' || isModalOpen()) return
  event.preventDefault()
  showSearch()
}
onMounted(() => window.addEventListener('keydown', onShortcut))
onBeforeUnmount(() => window.removeEventListener('keydown', onShortcut))
</script>

<template>
  <button
    type="button"
    :aria-label="t('layout.files.title')"
    :title="t('layout.files.title')"
    :aria-current="current('files')"
    @click="showFiles"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 6a2 2 0 0 1 2-2h4l2 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
    </svg>
  </button>
  <button
    type="button"
    :aria-label="t('layout.rail.search')"
    :title="t('layout.rail.searchTitle', { shortcut: shortcutKeys('search') })"
    :aria-keyshortcuts="shortcutAria('search')"
    :aria-current="current('search')"
    @click="showSearch"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </svg>
  </button>
  <button
    type="button"
    :aria-label="t('layout.rail.usages')"
    :title="t('layout.rail.usagesTitle', { shortcut: shortcutKeys('findUsages') })"
    :aria-current="current('usages')"
    @click="showUsages"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h10M4 12h16M4 17h10" />
      <circle cx="19" cy="7" r="1.6" />
    </svg>
  </button>
  <button
    type="button"
    :aria-label="t('layout.rail.problems')"
    :title="t('layout.rail.problems')"
    :aria-current="current('problems')"
    @click="showProblems"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4 21 19.5H3z" />
      <path d="M12 10v4.5M12 17.2v.1" />
    </svg>
  </button>
  <button
    type="button"
    aria-label="Jira"
    title="Jira"
    data-testid="toggle-jira"
    aria-haspopup="dialog"
    :aria-pressed="jiraOpen"
    @click="jiraOpen = !jiraOpen"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3 3 12l9 9 9-9z" />
      <path d="m12 8-4 4 4 4 4-4z" />
    </svg>
  </button>
  <JiraWindow v-if="jiraOpen" :anchor="jiraAnchor" @close="jiraOpen = false" />
  <!-- The side columns: pressed while the column is there (IDE-175). The first of them pushes
       itself and what follows to the foot of the rail. -->
  <button
    type="button"
    class="foot"
    :aria-label="t('layout.rail.leftColumn')"
    :title="t('layout.rail.leftColumnTitle', { shortcut: shortcutKeys('toggleLeftColumn') })"
    :aria-keyshortcuts="shortcutAria('toggleLeftColumn')"
    data-testid="toggle-left-column"
    :aria-pressed="!layout.folded.left"
    @click="layout.toggleFold('left')"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M9.5 5v14" />
    </svg>
  </button>
  <button
    type="button"
    :aria-label="t('layout.rail.rightColumn')"
    :title="t('layout.rail.rightColumnTitle', { shortcut: shortcutKeys('toggleRightColumn') })"
    :aria-keyshortcuts="shortcutAria('toggleRightColumn')"
    data-testid="toggle-right-column"
    :aria-pressed="!layout.folded.right"
    @click="layout.toggleFold('right')"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M14.5 5v14" />
    </svg>
  </button>
  <button
    type="button"
    :aria-label="t('layout.terminal.title')"
    :title="t('layout.terminal.title')"
    data-testid="toggle-terminal"
    :aria-pressed="layout.bottomShown.terminal"
    @click="layout.toggleBottom('terminal')"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="m7.5 10 3 2.5-3 2.5M13 15h4" />
    </svg>
  </button>
  <button
    type="button"
    :aria-label="t('layout.gitLog.title')"
    :title="t('layout.gitLog.title')"
    data-testid="toggle-git-log"
    :aria-pressed="layout.bottomShown.gitLog"
    @click="layout.toggleBottom('gitLog')"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="7" cy="6" r="1.8" />
      <circle cx="7" cy="18" r="1.8" />
      <circle cx="17" cy="9" r="1.8" />
      <path d="M7 7.8v8.4M17 10.8c0 3.4-3.5 3.2-9 5.6" />
    </svg>
  </button>
  <WorktreesButton />
</template>

<style scoped>
/* Pushes what follows to the bottom of the rail. */
.foot {
  margin-top: auto;
}

button {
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

button[aria-pressed='true'],
button[aria-current='true'] {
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
</style>
