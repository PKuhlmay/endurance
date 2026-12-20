<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { baseName as nameOf } from '../../../../shared/paths'
import type { Project } from '../../../../shared/projects'
import { shortCommit } from '../../git/diff-text'
import { t } from '../../i18n'
import { isUnsaved, useEditorStore } from '../../stores/editor'
import { useFilesStore } from '../../stores/files'
import { useGitBlameStore } from '../../stores/git-blame'
import { useGitDiffStore, type DiffTab } from '../../stores/git-diff'
import { useProjectsStore } from '../../stores/projects'
import ContextMenu from '../files/ContextMenu.vue'
import { pathKinds, pathMenuItems, pathTargetOf, type PathMenuAction } from '../files/path-menu'
import {
  closeInOrder,
  tabMenuItems,
  tabsToClose,
  type BlameItem,
  type TabMenuAction,
} from './tab-menu'

/** The tabs of the editor area of one project: its files, then its comparisons. */
const props = defineProps<{ project: Project }>()
const emit = defineEmits<{
  /** A tab was clicked: the user wants to work in that file. */
  chosen: []
}>()

const editor = useEditorStore()
const diffs = useGitDiffStore()
const files = useFilesStore()
const blames = useGitBlameStore()
const strip = useTemplateRef<HTMLElement>('strip')
const projects = useProjectsStore()
const inFront = computed(() => projects.activeId === props.project.id)

interface Tab {
  id: string
  name: string
  /** The file, or for a comparison the file that it compares. */
  path: string
  /** What tells a comparison from the file: "Vergleich", or the commit. Null for a file. */
  detail: string | null
  title: string
  closeTitle: string
  active: boolean
  unsaved: boolean
  attention: boolean
  deleted: boolean
  open(): void
  /** Resolves to whether the tab is gone. */
  close(): Promise<boolean>
  /** The menu entry for the blame column; null for a comparison, which has no such column. */
  blameItem(): BlameItem | null
  toggleBlame(): void
}

function fileTab(path: string): Tab {
  const projectId = props.project.id
  const buffer = editor.bufferOf(projectId, path)
  const name = nameOf(path)
  return {
    id: `file:${path}`,
    name,
    path,
    detail: null,
    title: path,
    closeTitle: t('editor.tab.close', { name }),
    active: path === editor.stateOf(projectId)?.activePath,
    unsaved: buffer !== undefined && isUnsaved(buffer),
    attention: !!buffer && (buffer.disk !== null || buffer.saveFailure !== null),
    deleted: buffer?.disk?.kind === 'deleted',
    open: () => editor.openFile(projectId, path),
    close: () => editor.closeFile(projectId, path),
    blameItem: () => (buffer ? blames.itemOf(buffer) : null),
    toggleBlame: () => {
      if (buffer) blames.toggle(buffer)
    },
  }
}

function diffTab(tab: DiffTab): Tab {
  const projectId = props.project.id
  const { request } = tab
  const name = nameOf(request.path)
  const commit = request.kind === 'commit' ? shortCommit(request.commit) : null
  return {
    id: `diff:${tab.key}`,
    name,
    path: request.path,
    detail: commit ?? t('editor.tab.comparison'),
    title:
      commit === null
        ? t('editor.tab.comparisonOf', { path: request.path })
        : t('editor.tab.comparisonInCommitOf', { commit, path: request.path }),
    closeTitle:
      commit === null
        ? t('editor.tab.closeComparison', { name })
        : t('editor.tab.closeComparisonOfCommit', { name, commit }),
    active: tab === diffs.frontOf(projectId),
    unsaved: false,
    attention: false,
    deleted: false,
    open: () => diffs.show(projectId, tab.key),
    close: async () => {
      diffs.close(projectId, tab.key)
      return true
    },
    blameItem: () => null,
    toggleBlame: () => {},
  }
}

const tabs = computed(() => [
  ...(editor.stateOf(props.project.id)?.openPaths ?? []).map(fileTab),
  ...diffs.tabsOf(props.project.id).map(diffTab),
])
const activeId = computed(() => tabs.value.find((tab) => tab.active)?.id)

const buttons = (): HTMLElement[] => [
  ...(strip.value?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
]

/** With more tabs than fit, the strip scrolls. The active tab is kept in sight. */
function revealActive(): void {
  // A project behind the front is not seen, and a drag of a separator or the window would run
  // this for every one of them on every frame (IDE-183). It runs when the project comes forward.
  if (!inFront.value) return
  strip.value
    ?.querySelector('.tab--active')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
watch([activeId, () => tabs.value.length, inFront], revealActive, { flush: 'post' })

let observer: ResizeObserver | undefined
onMounted(() => {
  if (strip.value === null) return
  observer = new ResizeObserver(revealActive)
  observer.observe(strip.value)
})
onBeforeUnmount(() => observer?.disconnect())

/** A mouse wheel only turns up and down; here that moves along the tabs. */
function scrollAlong(event: WheelEvent): void {
  if (strip.value === null || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
  strip.value.scrollLeft += event.deltaY
}

function choose(tab: Tab): void {
  tab.open()
  // In a file the user goes on to type. A comparison is only looked at.
  if (tab.detail === null) emit('chosen')
}

async function focusSelected(): Promise<void> {
  await nextTick()
  buttons()
    .find((button) => button.getAttribute('aria-selected') === 'true')
    ?.focus()
}

async function closeWithKeyboard(tab: Tab): Promise<void> {
  if (await tab.close()) await focusSelected()
}

/** The open context menu, for the tab with this id. */
const menu = ref<{ x: number; y: number; id: string } | null>(null)
const menuTab = computed(() => tabs.value.find((tab) => tab.id === menu.value?.id))

function closeMenu(back: boolean): void {
  const id = menu.value?.id
  menu.value = null
  if (!back) return
  const index = tabs.value.findIndex((tab) => tab.id === id)
  void nextTick(() => buttons()[index]?.focus())
}

async function chooseFromMenu(action: TabMenuAction | PathMenuAction): Promise<void> {
  const target = menuTab.value
  menu.value = null
  if (!target) return
  if (action === 'copy-path' || action === 'copy-absolute-path') {
    // For a comparison, this is the path of the file that it compares.
    void files.copyPath(props.project.id, target.path, pathKinds[action])
    await focusSelected()
    return
  }
  if (action === 'open-in-browser') {
    // What is saved opens; the text of the tab is not saved for it.
    void files.openInBrowser(props.project.id, target.path)
    await focusSelected()
    return
  }
  if (action === 'blame') {
    target.toggleBlame()
    await focusSelected()
    return
  }
  const closing = tabsToClose(tabs.value, target, action)
  // One question for all the unsaved files, and "Abbrechen" keeps every tab (IDE-192).
  const paths = closing.filter((tab) => tab.detail === null).map((tab) => tab.path)
  if (closing.length > 1 && !(await editor.confirmClosing(props.project.id, paths))) {
    await focusSelected()
    return
  }
  await closeInOrder(closing)
  await focusSelected()
}

/** The keys of a tab list: arrows, Home and End move and activate; Delete closes. */
function onKeydown(event: KeyboardEvent, index: number, tab: Tab): void {
  if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
    event.preventDefault()
    const box = buttons()[index]?.getBoundingClientRect()
    menu.value = { x: box?.left ?? 0, y: box?.bottom ?? 0, id: tab.id }
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    void closeWithKeyboard(tab)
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
  target.open()
  buttons()[targetIndex]?.focus()
}
</script>

<template>
  <div class="file-tabs">
    <div
      ref="strip"
      class="strip"
      role="tablist"
      :aria-label="t('editor.tab.list')"
      @wheel.passive="scrollAlong"
    >
      <div
        v-for="(tab, index) in tabs"
        :key="tab.id"
        class="tab"
        :class="{
          'tab--active': tab.active,
          'tab--unsaved': tab.unsaved,
          'tab--attention': tab.attention,
          'tab--deleted': tab.deleted,
        }"
        role="presentation"
        @contextmenu.prevent="menu = { x: $event.clientX, y: $event.clientY, id: tab.id }"
      >
        <button
          type="button"
          class="select"
          role="tab"
          :aria-selected="tab.active"
          :tabindex="tab.active ? 0 : -1"
          :title="tab.title"
          @click="choose(tab)"
          @keydown="onKeydown($event, index, tab)"
        >
          <span class="name">{{ tab.name }}</span>
          <template v-if="tab.detail !== null">
            {{ ' ' }}<span class="detail">{{ tab.detail }}</span>
          </template>
          <span v-if="tab.unsaved" class="visually-hidden">{{ t('editor.tab.unsaved') }}</span>
        </button>
        <!-- For the mouse. The keyboard and screen readers close with Delete on the tab,
             because a tab list may only contain tabs. -->
        <button
          type="button"
          class="close"
          tabindex="-1"
          aria-hidden="true"
          :title="tab.closeTitle"
          @mousedown.prevent
          @click="tab.close()"
        >
          <span class="cross">×</span>
          <span v-if="tab.unsaved" class="dot" />
        </button>
      </div>
    </div>
    <ContextMenu
      v-if="menu && menuTab"
      :label="t('editor.tab.actions', { name: menuTab.name })"
      :x="menu.x"
      :y="menu.y"
      :items="[
        ...tabMenuItems(tabs.length, menuTab.blameItem()),
        ...pathMenuItems(pathTargetOf(menuTab.detail === null, menuTab.name)),
      ]"
      @choose="chooseFromMenu"
      @close="closeMenu"
    />
  </div>
</template>

<style scoped>
.file-tabs {
  display: flex;
  flex-shrink: 0;
  height: var(--panel-header-height);
  background: var(--color-ground);
  border-bottom: 1px solid var(--color-line);
  user-select: none;
}

.strip {
  display: flex;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.tab {
  display: flex;
  flex: none;
  align-items: center;
  max-width: 260px;
  border-right: 1px solid var(--color-line);
  color: var(--color-text-secondary);
}

.tab--active {
  background: var(--color-surface);
  box-shadow: inset 0 2px 0 var(--color-accent);
  color: var(--color-text);
  font-weight: 500;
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
  min-width: 0;
  padding: 0 var(--space-1) 0 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail {
  margin-left: var(--space-05);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-weight: 400;
}

.tab--attention .name {
  color: var(--color-error);
}

.tab--deleted .name {
  text-decoration: line-through;
}

.close {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--control-height-xs);
  height: var(--control-height-xs);
  margin-right: var(--space-2);
  border-radius: var(--radius);
  color: var(--color-text-muted);
  font-weight: 400;
  line-height: 1;
}

.close:hover {
  background: var(--color-rail);
}

.close > * {
  grid-area: 1 / 1;
}

/* Unsaved: a dot in place of the cross, until the mouse is there. */
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-text);
}

.tab--unsaved .close .cross,
.tab--unsaved .close:hover .dot {
  visibility: hidden;
}

.tab--unsaved .close:hover .cross {
  visibility: visible;
}

.select:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -4px;
}
</style>
