<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { copiesFolderOf } from '../../../../shared/claude'
import { isAtOrBelowPath } from '../../../../shared/files'
import type { Project } from '../../../../shared/projects'
import { keepFocus } from '../../a11y/focus'
import { useSaidText } from '../../a11y/say-text'
import { sessionPanelId, sessionTabId } from '../../claude/tab-ids'
import { closeTabEvent } from '../../close-tab'
import { show, t } from '../../i18n'
import { useClaudeStore } from '../../stores/claude'
import { useLayoutStore } from '../../stores/layout'
import { focusTarget } from '../layout/area-focus'
import TerminalView from '../terminal/TerminalView.vue'
import AppNotice from '../app/AppNotice.vue'
import NewSessionChoice from './NewSessionChoice.vue'
import ResumeNotice from './ResumeNotice.vue'
import SessionTabs from './SessionTabs.vue'

/** The "claude" area of one project: session tabs and, per session, its terminal. */
const props = defineProps<{
  project: Project
  /** Whether this project is in front. */
  active: boolean
}>()

const claude = useClaudeStore()
const layout = useLayoutStore()
const root = useTemplateRef<HTMLElement>('root')
const add = useTemplateRef<HTMLButtonElement>('add')

const state = computed(() => claude.stateOf(props.project.id))
/** The tab of the session in front: it names the panel. Without a session there is none. */
const activeTabId = computed(() => {
  const index = state.value?.tabs.findIndex((tab) => tab.id === state.value?.activeId) ?? -1
  return index < 0 ? undefined : sessionTabId(props.project.id, index)
})
// "A session is being made": the line comes with its text, so the announcer says it (IDE-172).
useSaidText(() => (state.value?.creating ? t('claude.pane.creating') : null))
const sessions = computed(() =>
  (state.value?.tabs ?? []).flatMap(({ id, terminalId }) => {
    const display = claude.displayOf(id)
    return display ? [{ id, terminalId, display, active: id === state.value?.activeId }] : []
  }),
)

/** The session in front, if it is one that could not be continued. */
const stuck = computed(() => {
  const tab = state.value?.tabs.find((each) => each.id === state.value?.activeId)
  return tab?.problem ? { id: tab.id, title: tab.title, problem: tab.problem } : null
})

/** The session in front, if it works in a copy elsewhere. */
const inCopy = computed(() => {
  const id = state.value?.activeId
  const copy = id ? state.value?.copies.sessions[id] : undefined
  return id && copy ? { id, ...copy } : null
})

/**
 * "Zweig … mergen" (IDE-194): once the session in its copy has ended, while its branch is not
 * merged. `mergeNow` when the project is on the branch to merge into, `mergeLater` when it is
 * on another one, which is then said instead of offering a button.
 */
const mergeAfterEnd = computed(() => {
  const tab = state.value?.tabs.find((each) => each.id === state.value?.activeId)
  const ended = tab !== undefined && tab.status !== 'starting' && tab.status !== 'running'
  const merge = inCopy.value?.merge
  return ended && merge && merge.state !== 'none' ? merge : null
})
const mergeNow = computed(() => (mergeAfterEnd.value?.state === 'ready' ? mergeAfterEnd.value : null))
const mergeLater = computed(() =>
  mergeAfterEnd.value?.state === 'elsewhere' ? mergeAfterEnd.value : null,
)

/** Whether the session that cannot go on had a copy of this project. */
const lostCopy = computed(
  () =>
    stuck.value?.problem.kind === 'folder-gone' &&
    isAtOrBelowPath(stuck.value.problem.folder, copiesFolderOf(props.project.root)),
)

const branchText = (branch: string | null): string =>
  branch === null ? t('claude.branch.none') : t('claude.branch.on', { branch })

const create = (): Promise<void> => claude.createSession(props.project.id)

/** The note goes, and so does the button that had the focus: it moves on to the session. */
function dismissCopyNotice(): void {
  claude.dismissCopyNotice(props.project.id)
  keepFocus(() => focusTarget('claude'))
}

function dismissError(): void {
  claude.dismissError(props.project.id)
  keepFocus(() => focusTarget('claude'))
}

// --- A session in a copy of its own ---------------------------------------------------------

const choosing = ref(false)
const choice = useTemplateRef<InstanceType<typeof NewSessionChoice>>('choice')
/** The button that opened the form, to give it the cursor back. */
let chosenFrom: HTMLElement | null = null

function chooseCopy(event: MouseEvent): void {
  chosenFrom = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  choosing.value = true
}

async function cancelCopy(): Promise<void> {
  choosing.value = false
  await nextTick()
  if (chosenFrom?.isConnected) chosenFrom.focus()
}

watch(
  () => state.value?.focusRequests,
  async () => {
    // Not before the next tick: a view that comes to the front is still hidden before it, also
    // in a watcher that runs after the update, and a hidden terminal cannot take the focus.
    await nextTick()
    sessions.value.find((each) => each.active)?.display.focus()
  },
)

async function close(id: string): Promise<void> {
  if (!(await claude.close(props.project.id, id))) return
  await nextTick()
  // The next session has taken the cursor. Without one, it stays in the column.
  if (sessions.value.length === 0) add.value?.focus()
}

// ⌘W while the cursor is in this column: for its session, never for a file.
function onCloseTab(event: Event): void {
  event.preventDefault()
  // The form lies over the sessions, so it is what closes.
  if (choosing.value && choice.value) {
    choice.value.cancel()
    return
  }
  const id = state.value?.activeId
  if (id) void close(id)
}
onMounted(() => root.value?.addEventListener(closeTabEvent, onCloseTab))
onBeforeUnmount(() => root.value?.removeEventListener(closeTabEvent, onCloseTab))
</script>

<template>
  <div ref="root" class="claude-pane" data-testid="claude-pane">
    <div class="panel-header panel-header--bar header">
      <span class="title" role="heading" aria-level="2">{{ t('claude.pane.title') }}</span>
      <SessionTabs :project-id="project.id" @close="close" />
      <!-- Never disabled: a disabled button loses the cursor, and ⌘W would then close a file. -->
      <button
        ref="add"
        type="button"
        class="add"
        :aria-label="t('claude.pane.newSession')"
        :title="t('claude.pane.newSessionHere')"
        @click="create"
      >
        +
      </button>
      <button
        type="button"
        class="add add--word"
        :aria-label="t('claude.pane.newCopySession')"
        :title="t('claude.pane.newCopySessionHere')"
        @click="chooseCopy"
      >
        <span aria-hidden="true">⑂</span> {{ t('claude.pane.newCopyShort') }}
      </button>
    </div>

    <NewSessionChoice
      v-if="choosing"
      ref="choice"
      :project="project"
      @created="choosing = false"
      @cancel="cancelCopy"
    />

    <AppNotice
      v-if="state?.notInstalled"
      :text="t('claude.pane.notInstalled')"
      kind="error"
      :dismissible="false"
      data-testid="claude-not-installed"
    >
      <button type="button" class="button" @click="create">{{ t('claude.pane.retry') }}</button>
    </AppNotice>
    <AppNotice
      v-else-if="state?.error"
      :text="show(state.error)"
      kind="error"
      data-testid="claude-error"
      @dismiss="dismissError"
    />
    <AppNotice
      v-if="state?.copyNotice"
      :text="show(state.copyNotice)"
      data-testid="copy-notice"
      @dismiss="dismissCopyNotice"
    />
    <div v-if="inCopy" class="notice" :title="inCopy.folder" data-testid="session-copy">
      <p class="copy-name">
        {{ t('claude.pane.copyName', { name: inCopy.name, branch: branchText(inCopy.branch) }) }}
      </p>
      <p class="copy-hint">{{ t('claude.pane.copyHint') }}</p>
      <p v-if="mergeLater" class="copy-hint" data-testid="copy-merge-later">
        {{ t('claude.pane.mergeElsewhere', mergeLater) }}
      </p>
      <div class="copy-actions">
        <button type="button" class="button" @click="claude.openCopy(project.id, inCopy.id)">
          {{ t('claude.pane.openCopy') }}
        </button>
        <button
          v-if="mergeNow"
          type="button"
          class="button"
          data-testid="copy-merge"
          @click="claude.mergeCopy(project.id, inCopy.id)"
        >
          {{ t('claude.pane.merge', mergeNow) }}
        </button>
      </div>
    </div>
    <ResumeNotice
      v-if="stuck"
      :title="stuck.title"
      :problem="stuck.problem"
      :lost-copy="lostCopy"
      @restart="claude.restart(project.id, stuck.id, $event)"
      @close="close(stuck.id)"
    />

    <div
      :id="sessionPanelId(project.id)"
      class="body"
      role="tabpanel"
      :aria-labelledby="activeTabId"
    >
      <TerminalView
        v-for="each in sessions"
        :key="each.terminalId"
        :display="each.display"
        :shown="active && each.active && !layout.folded.right"
        :data-terminal-id="each.terminalId"
      />
      <div v-if="sessions.length === 0 && !state?.notInstalled" class="empty">
        <p>{{ t('claude.pane.empty') }}</p>
        <div class="empty-actions">
          <button type="button" class="button" @click="create">{{ t('claude.pane.start') }}</button>
          <button type="button" class="button" @click="chooseCopy">
            {{ t('claude.pane.startInCopy') }}
          </button>
        </div>
      </div>
      <p v-if="state?.creating" class="creating" data-testid="claude-creating">
        {{ t('claude.pane.creating') }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.claude-pane {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.header {
  align-items: stretch;
  padding: 0;
}

.title {
  display: flex;
  align-items: center;
  padding: 0 var(--space-3);
}

.add {
  flex: none;
  width: 34px;
  padding: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-title);
  font-weight: 400;
}

/* The fork sign needs its word: a sign alone says nothing to most (IDE-176). */
.add--word {
  width: auto;
  padding: 0 var(--space-3);
  font-size: var(--font-size-ui);
  white-space: nowrap;
}

.add:hover {
  background: var(--color-hover);
}

button:focus-visible {
  outline-offset: var(--focus-offset-inset);
}

.notice {
  flex-shrink: 0;
  margin: 0;
  padding: 10px 14px;
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.notice p {
  margin: 0 0 var(--space-2);
}

.copy-name {
  overflow-wrap: anywhere;
  font-weight: 600;
}

.copy-hint {
  color: var(--color-text-muted);
}

.copy-actions,
.empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.empty {
  padding: var(--space-2) 14px;
}

.empty p {
  margin: 0 0 var(--space-2);
  color: var(--color-text-muted);
}

.creating {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  margin: 0;
  padding: var(--space-15) 14px;
  background: var(--color-surface);
  border-top: 1px solid var(--color-line);
  color: var(--color-text-muted);
}
</style>
