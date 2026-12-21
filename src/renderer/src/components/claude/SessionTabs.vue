<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { sessionTitleLimit } from '../../../../shared/claude'
import { sessionMark } from '../../claude/status-summary'
import { claudeStatusText } from '../../claude/status-text'
import { sessionPanelId, sessionTabId } from '../../claude/tab-ids'
import { useInlineRename } from '../../composables/use-inline-rename'
import { useTabStrip } from '../../composables/use-tab-strip'
import { t } from '../../i18n'
import { useClaudeStore, type ClaudeTab } from '../../stores/claude'
import ContextMenu from '../files/ContextMenu.vue'

/** The tabs of the Claude sessions of one project: choose, rename and close. */
const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ close: [id: string] }>()

const claude = useClaudeStore()
const strip = useTemplateRef<HTMLElement>('strip')

const state = computed(() => claude.stateOf(props.projectId))
const tabs = computed(() => state.value?.tabs ?? [])

/** What a tab says about a claude that is not running. */
function ending({ status, exitCode, signal }: ClaudeTab): string | null {
  if (status === 'failed') return t('claude.tab.notStarted')
  if (status !== 'exited') return null
  // The numbers go in as text: an exit code is not a quantity to group by thousands.
  if (signal !== null) return t('claude.tab.endedWithSignal', { signal: String(signal) })
  return exitCode === 0 ? t('claude.tab.ended') : t('claude.tab.endedWithCode', { code: String(exitCode) })
}

/** The words for the mark: for screen readers, and on hover. */
const activityText = ({ status, activity }: ClaudeTab): string | undefined =>
  status === 'failed' ? undefined : claudeStatusText(activity)

function hoverText(tab: ClaudeTab): string {
  const hint = t('claude.tab.renameHint')
  const status = activityText(tab)
  return status === undefined ? hint : t('claude.tab.hover', { status, hint })
}

const tabStrip = useTabStrip(strip)
const rename = useInlineRename({ strip, focusTab: tabStrip.focusTab }, (id, name) => {
  void claude.rename(props.projectId, id, name)
})

watch(() => state.value?.activeId, tabStrip.scrollActiveIntoView, { flush: 'post' })

type MenuAction = 'rename' | 'close'

/** The open context menu, for the tab with this id (IDE-176, like the terminal tabs). */
const menu = ref<{ x: number; y: number; id: string } | null>(null)
const menuTab = computed(() => tabs.value.find((tab) => tab.id === menu.value?.id))
const menuItems = computed<{ action: MenuAction; label: string; key?: string }[]>(() => [
  { action: 'rename', label: t('claude.tab.menuRename'), key: 'F2' },
  { action: 'close', label: t('claude.tab.menuClose') },
])

function closeMenu(back: boolean): void {
  const id = menu.value?.id
  menu.value = null
  if (!back) return
  const index = tabs.value.findIndex((tab) => tab.id === id)
  void nextTick(() => tabStrip.focusTab(index))
}

function chooseFromMenu(action: MenuAction): void {
  const target = menuTab.value
  menu.value = null
  if (!target) return
  if (action === 'rename') void rename.begin(target.id, target.title)
  else emit('close', target.id)
}

/** The keys of a tab list: arrows, Home and End choose, Delete closes, F2 renames. */
function onKeydown(event: KeyboardEvent, index: number, tab: ClaudeTab): void {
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
  // Only Delete closes: the bare Backspace closes nothing (IDE-176).
  if (event.key === 'Delete') {
    event.preventDefault()
    emit('close', tab.id)
    return
  }
  tabStrip.navigate(event, index, tabs.value.length, (target) => {
    const next = tabs.value[target]
    if (next) claude.activate(props.projectId, next.id, { focus: false })
  })
}
</script>

<template>
  <div ref="strip" class="tab-strip" role="tablist" :aria-label="t('claude.tabs.label')">
    <div
      v-for="(tab, index) in tabs"
      :key="tab.id"
      class="tab"
      :class="{ 'tab--active': tab.id === state?.activeId, 'tab--ended': ending(tab) !== null }"
      role="presentation"
      @contextmenu.prevent="menu = { x: $event.clientX, y: $event.clientY, id: tab.id }"
    >
      <input
        v-if="rename.renaming.value === tab.id"
        v-model="rename.draft.value"
        type="text"
        class="field field--compact field--inset rename"
        :aria-label="t('claude.tab.nameField')"
        :maxlength="sessionTitleLimit"
        autocomplete="off"
        spellcheck="false"
        @keydown="rename.onFieldKeydown($event, tab.id, index)"
        @blur="rename.end(tab.id, true)"
      />
      <template v-else>
        <button
          type="button"
          class="tab__select select"
          role="tab"
          :id="sessionTabId(projectId, index)"
          :aria-controls="sessionPanelId(projectId)"
          :aria-selected="tab.id === state?.activeId"
          :aria-description="activityText(tab)"
          :data-phase="tab.activity.phase"
          :tabindex="tab.id === state?.activeId ? 0 : -1"
          :title="hoverText(tab)"
          aria-keyshortcuts="F2"
          @click="claude.activate(projectId, tab.id)"
          @dblclick="rename.begin(tab.id, tab.title)"
          @keydown="onKeydown($event, index, tab)"
        >
          <!-- The shape tells the status, the color only helps. -->
          <span
            v-if="sessionMark(tab)"
            class="mark"
            :data-mark="sessionMark(tab)"
            aria-hidden="true"
          /><span class="name">{{ tab.title }}</span
          ><span v-if="ending(tab)" class="ending"> · {{ ending(tab) }}</span>
        </button>
        <!-- For the mouse. The keyboard and screen readers close with Delete on the tab,
             because a tab list may only contain tabs. -->
        <button
          type="button"
          class="tab__close"
          tabindex="-1"
          aria-hidden="true"
          :title="t('claude.tab.close', { title: tab.title })"
          @mousedown.prevent
          @click="emit('close', tab.id)"
        >
          ×
        </button>
      </template>
    </div>
    <ContextMenu
      v-if="menu && menuTab"
      :label="t('claude.tab.menuLabel', { title: menuTab.title })"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
      @choose="chooseFromMenu"
      @close="closeMenu"
    />
  </div>
</template>

<style scoped>
.tab:first-child {
  border-left: 1px solid var(--color-line);
}

.select {
  display: flex;
  align-items: center;
  white-space: pre;
}

.name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Working is a dot and waiting a square, as in the design. The others have shapes of their
   own, so that no two differ in color alone. */
.mark {
  flex: none;
  width: 8px;
  height: 8px;
  margin-right: var(--space-15);
}

.mark[data-mark='working'] {
  border-radius: 50%;
  background: var(--color-working-mark);
}

.mark[data-mark='waiting'] {
  border-radius: 2px;
  background: var(--color-waiting-mark);
}

/* A ring: ready for a prompt. */
.mark[data-mark='idle'] {
  border: 1.5px solid var(--color-text-muted);
  border-radius: 50%;
}

/* A check mark. */
.mark[data-mark='done'] {
  width: 10px;
  height: 10px;
  background: var(--color-accent);
  clip-path: polygon(0 55%, 16% 39%, 38% 61%, 84% 12%, 100% 28%, 38% 93%);
}

/* A triangle. */
.mark[data-mark='error'] {
  width: 10px;
  height: 9px;
  background: var(--color-error);
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}

/* A flat bar. */
.mark[data-mark='ended'] {
  height: 2px;
  background: var(--color-text-muted);
}

/* The weight stays, so that the chosen tab is no wider than before and its neighbours stay put. */
.tab--active {
  font-weight: 400;
}

/* A session that has ended: its name is quiet, the words after it say why. */
.tab--ended .name {
  color: var(--color-text-muted);
}

.ending {
  color: var(--color-text-muted);
  font-weight: 400;
}

.rename {
  width: 140px;
  margin: 0 var(--space-15);
}
</style>
