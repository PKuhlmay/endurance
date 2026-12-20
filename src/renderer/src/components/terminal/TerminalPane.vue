<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { terminalTitleLimit } from '../../../../shared/terminal'
import { useSaidText } from '../../a11y/say-text'
import { closeTabEvent } from '../../close-tab'
import { t } from '../../i18n'
import { useLayoutStore } from '../../stores/layout'
import { useTerminalStore, type TerminalTab } from '../../stores/terminal'
import ContextMenu from '../files/ContextMenu.vue'
import TerminalView from './TerminalView.vue'

/** The "terminal" area of one project: terminal tabs and the terminals. */
const props = defineProps<{
  project: Project
  /** Whether this project is in front. */
  active: boolean
}>()

const terminals = useTerminalStore()
const layout = useLayoutStore()
const root = useTemplateRef<HTMLElement>('root')
const strip = useTemplateRef<HTMLElement>('strip')
const add = useTemplateRef<HTMLButtonElement>('add')

const state = computed(() => terminals.stateOf(props.project.id))
const tabs = computed(() =>
  (state.value?.tabs ?? []).flatMap((tab) => {
    const display = terminals.displayOf(tab.id)
    return display ? [{ tab, display, active: tab.id === state.value?.activeId }] : []
  }),
)

/** What a tab says about a program that is not running. */
const ending = ({ status }: TerminalTab): string | null =>
  status === 'exited'
    ? t('terminal.tab.ended')
    : status === 'failed'
      ? t('terminal.tab.notStarted')
      : null

/** The action that starts the program of an ended tab again (IDE-194). */
const restartLabel = ({ kind }: TerminalTab): string =>
  kind === 'script' ? t('terminal.restart.script') : t('terminal.restart.shell')

/** The tab in front, if its program has ended: the pane offers to start it again. */
const endedFront = computed(() => {
  const tab = tabs.value.find((each) => each.active)?.tab
  return tab && ending(tab) !== null ? tab : null
})

// That a program has ended, and why a terminal did not start, is said through the announcer: the
// lines come with their text (IDE-172).
useSaidText(() =>
  endedFront.value
    ? endedFront.value.status === 'failed'
      ? t('terminal.ended.notStarted', { title: endedFront.value.title })
      : t('terminal.ended.text', { title: endedFront.value.title })
    : null,
)
useSaidText(() => state.value?.error, 'assertive')

/** Starts it again; the cursor goes into the new terminal (the store asks for it). */
const restart = (id: string): void => terminals.restart(props.project.id, id)

// A pane is mounted when its project first comes to the front.
onMounted(() => terminals.openFirstShell(props.project.id))
// The folder was restricted when the pane first showed: the shell it waited for starts now.
watch(
  () => props.project.trusted,
  (trusted) => {
    if (trusted === true) terminals.openFirstShell(props.project.id)
  },
)

watch(
  () => state.value?.focusRequests,
  async () => {
    // Not before the next tick: a view that comes to the front is still hidden before it, also
    // in a watcher that runs after the update, and a hidden terminal cannot take the focus.
    await nextTick()
    tabs.value.find((each) => each.active)?.display.focus()
  },
)
watch(
  () => state.value?.activeId,
  () =>
    strip.value
      ?.querySelector('.tab--active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
  { flush: 'post' },
)

async function close(id: string): Promise<void> {
  if (!(await terminals.close(props.project.id, id))) return
  await nextTick()
  // The next terminal has taken the cursor. Without one, it stays in the pane.
  if (tabs.value.length === 0) add.value?.focus()
}

// ⌘W while the cursor is in this pane: for its tab, never for a file.
function onCloseTab(event: Event): void {
  event.preventDefault()
  const id = state.value?.activeId
  if (id) void close(id)
}
onMounted(() => root.value?.addEventListener(closeTabEvent, onCloseTab))
onBeforeUnmount(() => root.value?.removeEventListener(closeTabEvent, onCloseTab))

const buttons = (): HTMLElement[] => [
  ...(strip.value?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
]

// --- Renaming ------------------------------------------------------------------------------

const renaming = ref<string | null>(null)
const draft = ref('')

async function beginRename({ id, title }: TerminalTab): Promise<void> {
  renaming.value = id
  draft.value = title
  await nextTick()
  const field = strip.value?.querySelector('input')
  field?.focus()
  field?.select()
}

/** Takes the new name, or drops it. Whatever comes after the first call for a field is ignored. */
function endRename(id: string, keep: boolean): boolean {
  // Removing the field takes its focus away, which would arrive here a second time.
  if (renaming.value !== id) return false
  renaming.value = null
  if (keep) terminals.rename(props.project.id, id, draft.value)
  return true
}

async function onFieldKeydown(event: KeyboardEvent, id: string, index: number): Promise<void> {
  if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
  event.preventDefault()
  if (!endRename(id, event.key === 'Enter')) return
  await nextTick()
  buttons()[index]?.focus()
}

// --- Context menu --------------------------------------------------------------------------

type MenuAction = 'rename' | 'restart' | 'close'
interface MenuItem {
  action: MenuAction
  label: string
  key?: string
}

/** The open context menu, for the tab with this id. */
const menu = ref<{ x: number; y: number; id: string } | null>(null)
const menuTab = computed(() => tabs.value.find(({ tab }) => tab.id === menu.value?.id)?.tab)

const menuItems = computed((): MenuItem[] => [
  { action: 'rename', label: t('terminal.menu.rename'), key: 'F2' },
  // Only where there is something to start again.
  ...(menuTab.value && ending(menuTab.value) !== null
    ? [{ action: 'restart', label: restartLabel(menuTab.value) } satisfies MenuItem]
    : []),
  { action: 'close', label: t('terminal.menu.close') },
])
// The menu hangs on this pane; it must not stay open over another project's.
watch(
  () => props.active,
  (isActive) => {
    if (!isActive) menu.value = null
  },
)

function closeMenu(back: boolean): void {
  const id = menu.value?.id
  menu.value = null
  if (!back) return
  const index = tabs.value.findIndex(({ tab }) => tab.id === id)
  void nextTick(() => buttons()[index]?.focus())
}

function chooseFromMenu(action: MenuAction): void {
  const target = menuTab.value
  menu.value = null
  if (!target) return
  if (action === 'rename') void beginRename(target)
  else if (action === 'restart') restart(target.id)
  else void close(target.id)
}

// --- Keys ----------------------------------------------------------------------------------

/** The keys of a tab list: arrows, Home and End choose a tab, Delete closes it, F2 renames. */
function onKeydown(event: KeyboardEvent, index: number, tab: TerminalTab): void {
  if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
    event.preventDefault()
    const box = buttons()[index]?.getBoundingClientRect()
    menu.value = { x: box?.left ?? 0, y: box?.bottom ?? 0, id: tab.id }
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'F2') {
    event.preventDefault()
    void beginRename(tab)
    return
  }
  const { id } = tab
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    void close(id)
    return
  }
  const count = tabs.value.length
  const targets: Partial<Record<string, number>> = {
    ArrowLeft: (index - 1 + count) % count,
    ArrowRight: (index + 1) % count,
    Home: 0,
    End: count - 1,
  }
  const targetIndex = targets[event.key] ?? -1
  const target = tabs.value[targetIndex]
  if (!target) return
  event.preventDefault()
  // The cursor stays on the tabs, so that the keys go on working.
  terminals.activate(props.project.id, target.tab.id, { focus: false })
  buttons()[targetIndex]?.focus()
}
</script>

<template>
  <div ref="root" class="terminal-pane" data-testid="terminal-pane">
    <div class="panel-header panel-header--bar panel-header--compact header">
      <span class="title">{{ t('terminal.pane.title') }}</span>
      <div ref="strip" class="strip" role="tablist" :aria-label="t('terminal.tabs.label')">
        <div
          v-for="({ tab, active: chosen }, index) in tabs"
          :key="tab.id"
          class="tab"
          :class="{ 'tab--active': chosen, 'tab--ended': ending(tab) !== null }"
          role="presentation"
          @contextmenu.prevent="menu = { x: $event.clientX, y: $event.clientY, id: tab.id }"
        >
          <input
            v-if="renaming === tab.id"
            v-model="draft"
            type="text"
            class="field"
            :aria-label="t('terminal.tab.nameField')"
            :maxlength="terminalTitleLimit"
            autocomplete="off"
            spellcheck="false"
            @keydown="onFieldKeydown($event, tab.id, index)"
            @blur="endRename(tab.id, true)"
          />
          <template v-else>
            <button
              type="button"
              class="select"
              role="tab"
              :aria-selected="chosen"
              :tabindex="chosen ? 0 : -1"
              :title="t('terminal.tab.renameHint')"
              aria-keyshortcuts="F2"
              @click="terminals.activate(project.id, tab.id)"
              @dblclick="beginRename(tab)"
              @keydown="onKeydown($event, index, tab)"
            >
              <span class="name">{{ tab.title }}</span
              ><span v-if="ending(tab)" class="ending"> · {{ ending(tab) }}</span>
            </button>
            <!-- For the mouse. The keyboard and screen readers close with Delete on the tab,
                 because a tab list may only contain tabs. -->
            <button
              type="button"
              class="close"
              tabindex="-1"
              aria-hidden="true"
              :title="t('terminal.tab.close', { title: tab.title })"
              @mousedown.prevent
              @click="close(tab.id)"
            >
              ×
            </button>
          </template>
        </div>
      </div>
      <button
        ref="add"
        type="button"
        class="add"
        :aria-label="t('terminal.pane.new')"
        :title="t('terminal.pane.new')"
        @click="terminals.openShell(project.id)"
      >
        +
      </button>
    </div>
    <!-- Over the terminal, which has nothing more to say. A start again is the user's choice. -->
    <div v-if="endedFront" class="ended" data-testid="terminal-ended">
      <span class="ended-text">
        {{
          endedFront.status === 'failed'
            ? t('terminal.ended.notStarted', { title: endedFront.title })
            : t('terminal.ended.text', { title: endedFront.title })
        }}
      </span>
      <button type="button" class="restart" @click="restart(endedFront.id)">
        {{ restartLabel(endedFront) }}
      </button>
    </div>
    <div class="body">
      <TerminalView
        v-for="each in tabs"
        :key="each.tab.id"
        :display="each.display"
        :shown="active && layout.bottomShown.terminal && each.active"
        :data-terminal-id="each.tab.id"
      />
      <p v-if="tabs.length === 0" class="hint">{{ t('terminal.pane.empty') }}</p>
      <p v-if="state?.error" class="hint hint--error" data-testid="terminal-error">
        {{ state.error }}
      </p>
    </div>
    <ContextMenu
      v-if="menu && menuTab"
      :label="t('terminal.menu.label', { title: menuTab.title })"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
      @choose="chooseFromMenu"
      @close="closeMenu"
    />
  </div>
</template>

<style scoped>
.terminal-pane {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.header {
  gap: var(--space-1);
  padding: 0 10px;
}

.title {
  margin-right: var(--space-2);
}

.strip {
  display: flex;
  gap: var(--space-1);
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.tab {
  display: flex;
  flex: none;
  align-items: center;
  height: 22px;
  border: 1px solid transparent;
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  font-weight: 400;
}

.tab--active {
  background: var(--color-surface);
  border-color: var(--color-line);
  color: var(--color-text);
}

button {
  padding: 0;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.select {
  align-self: stretch;
  padding: 0 var(--space-1) 0 var(--space-2);
  white-space: nowrap;
}

.name {
  display: inline-block;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
}

.ending {
  color: var(--color-text-muted);
}

.field {
  width: 140px;
  min-height: var(--control-height-xs);
  margin: 0 var(--space-05);
  padding: 0 var(--space-15);
  background: var(--color-surface);
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
  color: var(--color-text);
  font: inherit;
}

.close {
  width: 16px;
  height: 16px;
  margin-right: var(--space-1);
  border-radius: var(--radius-small);
  color: var(--color-text-muted);
  line-height: 1;
}

.close:hover {
  background: var(--color-rail);
}

.add {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  font-weight: 400;
}

.add:hover {
  background: var(--color-rail);
}

button:focus-visible,
.field:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.body {
  position: relative;
  flex: 1;
  min-height: 0;
  background: var(--color-surface);
}

.ended {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  padding: var(--space-1) var(--space-3);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.ended-text {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.restart {
  flex: none;
  min-height: 22px;
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  font-weight: 500;
  white-space: nowrap;
}

.restart:hover {
  background: var(--color-hover);
}

.hint {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  color: var(--color-text-muted);
}

/* Over the terminal, which fills the body. */
.hint--error {
  position: absolute;
  inset: auto 0 0;
  z-index: var(--z-raised);
  background: var(--color-surface);
  color: var(--color-error);
}
</style>
