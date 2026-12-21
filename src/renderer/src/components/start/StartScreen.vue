<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { keepFocus } from '../../a11y/focus'
import { announceHits } from '../../a11y/hits'
import { useProjectsStore } from '../../stores/projects'
import { useStartStore } from '../../stores/start'
import { useStateStore } from '../../stores/state'
import AppNotice from '../app/AppNotice.vue'
import ProjectError from '../projects/ProjectError.vue'
import StateNotice from '../state/StateNotice.vue'
import CloneDialog from './CloneDialog.vue'
import FailureMessage from './FailureMessage.vue'
import MissingProjects from './MissingProjects.vue'
import RecentList from './RecentList.vue'
import { matchesSearch } from './recent-list'
import { t } from '../../i18n'
import { shortcutLabel } from '../../platform'
import './controls.css'

/**
 * The project selection: shown while no project is open, and on request over the workbench
 * (`closable`).
 */
defineProps<{ closable?: boolean }>()
const emit = defineEmits<{
  /** The user opened a project; it may have been open already. */
  opened: []
  /** Back to the projects, without opening one. */
  close: []
}>()

const projects = useProjectsStore()
const start = useStartStore()
const state = useStateStore()

const isCloneDialogShown = ref(false)
const search = ref('')
const searchField = useTemplateRef<HTMLInputElement>('searchField')
const recentList = useTemplateRef<InstanceType<typeof RecentList>>('recentList')
const selected = shallowRef<ReadonlySet<string>>(new Set())

const available = computed(() => start.recent.filter((project) => project.exists))
const matches = computed(() =>
  start.recent.filter((project) => matchesSearch(project, search.value)),
)
const shown = computed(() => matches.value.filter((project) => project.exists))
const missing = computed(() => matches.value.filter((project) => !project.exists))
/** In the order of the list. Includes entries that the search hides at the moment. */
const selection = computed(() =>
  available.value.map((project) => project.root).filter((root) => selected.value.has(root)),
)
const selectionText = computed(() => {
  const count = selection.value.length
  return count === 0 ? t('start.selection.none') : t('start.selection.count', { count })
})

onMounted(() => {
  searchField.value?.focus()
  void start.load()
})

// What a screen reader hears of a search: the number of hits, once typing pauses (IDE-172).
watch(
  () => [search.value.trim(), matches.value.length] as const,
  ([text, count]) => announceHits(text === '' ? null : count),
)
onBeforeUnmount(() => announceHits(null))

/** Opens the given projects; without any, the selection. */
async function open(roots: string[] = []): Promise<void> {
  const wanted = roots.length > 0 ? roots : selection.value
  if (wanted.length === 0) return
  const failed = await projects.openPaths(wanted)
  // A folder may have vanished since the list was read.
  if (failed.length > 0) await start.load()
  if (failed.length < wanted.length) emit('opened')
}

async function removeMissing(root: string): Promise<void> {
  await start.remove(root)
  // The button that was pressed is gone with its entry.
  keepFocus(() => searchField.value)
}

function onRestoreChange(event: Event): void {
  if (event.target instanceof HTMLInputElement) void state.setRestoreOnStart(event.target.checked)
}

/**
 * Return in the search field: the selection, or without one the first match. The Return that
 * confirms an input method's text is not meant for the list.
 */
function openFromSearch(event: KeyboardEvent): void {
  event.preventDefault()
  if (event.isComposing) return
  const first = shown.value[0]
  if (selection.value.length > 0) void open()
  else if (first) void open([first.root])
}

async function openFromDialog(): Promise<void> {
  if (await projects.openFromDialog()) emit('opened')
}

async function createProject(): Promise<void> {
  if (await start.createProject()) emit('opened')
}
</script>

<template>
  <div class="start" data-testid="start-screen">
    <header class="start-title">{{ t('start.title') }}</header>
    <div class="start-body">
      <div class="actions">
        <h1>{{ t('start.open.heading') }}</h1>
        <button type="button" class="button button--large button--primary" @click="openFromDialog">
          {{ t('start.open.folder') }}
        </button>
        <button type="button" class="button button--large" @click="isCloneDialogShown = true">
          {{ t('start.open.clone') }}
        </button>
        <button type="button" class="button button--large" @click="createProject">
          {{ t('start.open.create') }}
        </button>
        <div class="actions-foot">
          <button v-if="closable" type="button" class="button button--large" @click="emit('close')">
            {{ t('start.open.back') }}
          </button>
          <label class="restore">
            <input
              type="checkbox"
              :checked="state.restoreOnStart"
              @change="onRestoreChange"
            />
            <span>{{ t('start.restore') }}</span>
          </label>
        </div>
      </div>
      <main class="recent">
        <input
          ref="searchField"
          v-model="search"
          type="search"
          class="field field--large start-field"
          :aria-label="t('start.search')"
          :placeholder="t('start.search')"
          autocomplete="off"
          spellcheck="false"
          autofocus
          @keydown.enter="openFromSearch"
          @keydown.down.prevent="recentList?.focusFirst()"
        />
        <ProjectError class="notices" />
        <StateNotice class="notices" />
        <AppNotice
          v-if="start.error"
          class="notices"
          :text="start.error"
          kind="error"
          data-testid="start-error"
          @dismiss="start.dismissError()"
        />
        <FailureMessage
          v-if="start.createError"
          class="notices"
          dismissible
          :failure="start.createError"
          @dismiss="start.dismissCreateError()"
        />
        <div class="caption">
          <span>{{ t('start.recent.caption') }}</span>
          <span>{{ shortcutLabel(t('start.recent.hint')) }}</span>
        </div>
        <div class="entries">
          <RecentList
            v-show="shown.length > 0"
            ref="recentList"
            v-model:selected="selected"
            :projects="shown"
            :branches="start.branches"
            :now="start.loadedAt"
            @open="open"
          />
          <p v-if="!start.loaded" class="empty loading-line">{{ t('common.loading') }}</p>
          <template v-else>
            <p v-if="start.recent.length === 0" class="empty">
              {{ t('start.recent.empty') }}
            </p>
            <p v-else-if="matches.length === 0" class="empty">{{ t('start.recent.noMatches') }}</p>
          </template>
          <MissingProjects :projects="missing" @remove="removeMissing" />
        </div>
        <footer v-if="available.length > 0">
          <span aria-live="polite">{{ selectionText }}</span>
          <button
            type="button"
            class="button button--large button--primary"
            :aria-disabled="selection.length === 0"
            @click="open()"
          >
            {{ t('start.recent.openAsTabs') }}
          </button>
        </footer>
      </main>
    </div>
    <CloneDialog
      v-if="isCloneDialogShown"
      @cloned="emit('opened')"
      @close="isCloneDialogShown = false"
    />
  </div>
</template>

<style scoped>
.start {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--color-surface);
  font-size: var(--font-size-medium);
}

/* The title bar of this screen: it moves the window and holds the macOS window buttons. */
.start-title {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  height: var(--titlebar-height);
  padding: 0 var(--traffic-lights-space);
  background: var(--color-chrome);
  border-bottom: 1px solid var(--color-line);
  color: var(--color-text-secondary);
  font-weight: 500;
  user-select: none;
}

/* A handle only where the page draws the title bar; elsewhere the system's own is the handle (IDE-164). */
:root[data-platform='darwin'] .start-title {
  -webkit-app-region: drag;
}

.start-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.actions {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-2);
  width: 250px;
  padding: var(--space-6) var(--space-4);
  overflow-y: auto;
  background: var(--color-ground);
  border-right: 1px solid var(--color-line);
}

h1 {
  margin: 0 0 var(--space-3) var(--space-1);
  font-size: 20px;
  font-weight: 600;
}

/* At the foot of the column: the way back, and the choice of what the next start does. */
.actions-foot {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-top: auto;
}

.restore {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  color: var(--color-text-secondary);
  font-size: var(--font-size-ui);
}

.restore input {
  flex: none;
  margin: var(--space-1) 0 0;
  accent-color: var(--color-accent);
}

.recent {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  padding: var(--space-6) var(--space-6) 0;
}

/* The notices of this screen stand as boxes, not as strips above a pane. */
.notices {
  margin: var(--space-3) var(--space-1) 0;
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
}

.caption {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-1) var(--space-4);
  margin: var(--space-5) var(--space-1) var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-ui);
}

.entries {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.empty {
  margin: var(--space-2) var(--space-1);
  color: var(--color-text-muted);
}

footer {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding: 14px var(--space-1);
  border-top: 1px solid var(--color-line);
  color: var(--color-text-secondary);
}
</style>
