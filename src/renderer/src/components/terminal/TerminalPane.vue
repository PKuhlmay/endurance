<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { terminalTitleLimit } from '../../../../shared/terminal'
import { useSaidText } from '../../a11y/say-text'
import { closeTabEvent } from '../../close-tab'
import { useInlineRename } from '../../composables/use-inline-rename'
import { useTabStrip } from '../../composables/use-tab-strip'
import { t } from '../../i18n'
import { useLayoutStore } from '../../stores/layout'
import { useTerminalStore, type TerminalTab } from '../../stores/terminal'
import ContextMenu from '../app/ContextMenu.vue'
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

const tabStrip = useTabStrip(strip)
const rename = useInlineRename({ strip, focusTab: tabStrip.focusTab }, (id, name) =>
  terminals.rename(props.project.id, id, name),
)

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
watch(() => state.value?.activeId, tabStrip.scrollActiveIntoView, { flush: 'post' })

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

/** The ids that tie the tabs to the place of the terminals (IDE-176). */
const panelId = computed(() => `terminal-panel-${props.project.id}`)
const tabId = (index: number): string => `terminal-tab-${props.project.id}-${index}`
/** The tab of the terminal in front: it names the panel. */
const activeTabId = computed(() => {
  const index = tabs.value.findIndex(({ active: chosen }) => chosen)
  return index < 0 ? undefined : tabId(index)
})

function closeMenu(back: boolean): void {
  const id = menu.value?.id
  menu.value = null
  if (!back) return
  const index = tabs.value.findIndex(({ tab }) => tab.id === id)
  void nextTick(() => tabStrip.focusTab(index))
}

function chooseFromMenu(action: MenuAction): void {
  const target = menuTab.value
  menu.value = null
  if (!target) return
  if (action === 'rename') void rename.begin(target.id, target.title)
  else if (action === 'restart') restart(target.id)
  else void close(target.id)
}

// --- Keys ----------------------------------------------------------------------------------

/** The keys of a tab list: arrows, Home and End choose a tab, Delete closes it, F2 renames. */
function onKeydown(event: KeyboardEvent, index: number, tab: TerminalTab): void {
  if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
    event.preventDefault()
    menu.value = { ...tabStrip.anchorOf(index), id: tab.id }
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'F2') {
    event.preventDefault()
    void rename.begin(tab.id, tab.title)
    return
  }
  const { id } = tab
  // Only Delete closes: the bare Backspace closes nothing (IDE-176).
  if (event.key === 'Delete') {
    event.preventDefault()
    void close(id)
    return
  }
  tabStrip.navigate(event, index, tabs.value.length, (target) => {
    const next = tabs.value[target]
    if (next) terminals.activate(props.project.id, next.tab.id, { focus: false })
  })
}
</script>

<template>
  <div ref="root" class="terminal-pane" data-testid="terminal-pane">
    <div class="panel-header panel-header--bar panel-header--compact header">
      <span class="title" role="heading" aria-level="2">{{ t('terminal.pane.title') }}</span>
      <div ref="strip" class="tab-strip tab-strip--compact" role="tablist" :aria-label="t('terminal.tabs.label')">
        <div
          v-for="({ tab, active: chosen }, index) in tabs"
          :key="tab.id"
          class="tab"
          :class="{ 'tab--active': chosen, 'tab--ended': ending(tab) !== null }"
          role="presentation"
          @contextmenu.prevent="menu = { x: $event.clientX, y: $event.clientY, id: tab.id }"
        >
          <input
            v-if="rename.renaming.value === tab.id"
            v-model="rename.draft.value"
            type="text"
            class="field field--compact field--inset rename"
            :aria-label="t('terminal.tab.nameField')"
            :maxlength="terminalTitleLimit"
            autocomplete="off"
            spellcheck="false"
            @keydown="rename.onFieldKeydown($event, tab.id, index)"
            @blur="rename.end(tab.id, true)"
          />
          <template v-else>
            <button
              type="button"
              class="tab__select"
              role="tab"
              :id="tabId(index)"
              :aria-controls="panelId"
              :aria-selected="chosen"
              :tabindex="chosen ? 0 : -1"
              :title="t('terminal.tab.renameHint')"
              aria-keyshortcuts="F2"
              @click="terminals.activate(project.id, tab.id)"
              @dblclick="rename.begin(tab.id, tab.title)"
              @keydown="onKeydown($event, index, tab)"
            >
              <span class="name">{{ tab.title }}</span
              ><span v-if="ending(tab)" class="ending"> · {{ ending(tab) }}</span>
            </button>
            <!-- For the mouse. The keyboard and screen readers close with Delete on the tab,
                 because a tab list may only contain tabs. -->
            <button
              type="button"
              class="tab__close"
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
        class="icon-button"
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
      <button type="button" class="button button--small" @click="restart(endedFront.id)">
        {{ restartLabel(endedFront) }}
      </button>
    </div>
    <div :id="panelId" class="body" role="tabpanel" :aria-labelledby="activeTabId">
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
  container-type: inline-size;
  gap: var(--space-1);
  padding: 0 10px;
}

.title {
  margin-right: var(--space-2);
}

/* In a narrow pane shorter, so that a whole tab fits beside the title and the "+" (IDE-175). */
.name {
  display: inline-block;
  max-width: clamp(40px, 100cqw - 110px, 180px);
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
}

/* A terminal whose program has ended: its name is quiet, the words after it say why. */
.tab--ended .name {
  color: var(--color-text-muted);
}

.ending {
  color: var(--color-text-muted);
}

.rename {
  width: 140px;
  margin: 0 var(--space-05);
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
