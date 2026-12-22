<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { childPath } from '../../../../shared/files'
import { isCheckable, isDiscardable, type GitChange } from '../../../../shared/git'
import type { Project } from '../../../../shared/projects'
import { belowRoot, changeLetter, changeWord, fileLabel, nameOf } from '../../git/change-text'
import {
  changeTreeOf,
  folderCheckState,
  folderCheckStates,
  selectionToDiscard,
  visibleRows,
  type ChangeRow,
  type FolderRow,
} from '../../git/change-tree'
import { t } from '../../i18n'
import { useGitChangeTreeStore } from '../../stores/git-change-tree'
import { useGitConflictsStore } from '../../stores/git-conflicts'
import { useGitDiffStore } from '../../stores/git-diff'
import { useGitStore } from '../../stores/git'
import { useGitIgnoreStore } from '../../stores/git-ignore'
import ContextMenu from '../app/ContextMenu.vue'
import FileIcon from '../files/FileIcon.vue'
import { mainKey, shortcutKeys } from '../../platform'
import { treeKey } from '../../composables/use-tree-keyboard'
import { useVirtualRows } from '../../composables/use-virtual-rows'
import { rowHeights } from '../../row-heights'

/**
 * The changed files of one project as a tree of folders, with their checkboxes. With many
 * rows, only those in sight are drawn, and the one with the focus. It is the "tree with
 * checkboxes" of the ARIA authoring practices: the tree items are the stops of the keyboard,
 * one at a time is in the tab order, the arrows move (→ and ← open and close a folder), Space
 * checks (`aria-checked`, `mixed` for a folder), and Enter shows a file's change or opens a
 * folder. The checkbox in a row is for the mouse and hidden from assistive technology.
 */
const props = defineProps<{ project: Project; changes: GitChange[] }>()

const git = useGitStore()
const diffs = useGitDiffStore()
const folders = useGitChangeTreeStore()
const ignores = useGitIgnoreStore()
const conflicts = useGitConflictsStore()

/** Matches the height of `.row` (`--row-height`, see row-heights.ts). */
const rowHeight = rowHeights.list
/** Rows drawn above and below those in sight. */
const overscan = 6

const viewport = useTemplateRef<HTMLElement>('viewport')
/** The row that is in the tab order, by `ChangeRow.id`. */
const current = ref<string | null>(null)

const tree = computed(() => changeTreeOf(props.project.root, props.changes))
const rows = computed(() =>
  visibleRows(tree.value, (key) => folders.isExpanded(props.project.id, key)),
)

const currentIndex = computed(() => {
  const index = rows.value.findIndex((row) => row.id === current.value)
  return Math.max(index, 0)
})

const virtual = useVirtualRows({
  viewport,
  count: () => rows.value.length,
  kept: () => currentIndex.value,
  rowHeight,
  overscan,
})

const drawn = computed(() =>
  virtual.indexes.value.flatMap((index) => {
    const row = rows.value[index]
    return row ? [{ index, row }] : []
  }),
)

/** The tree item of a row: it has the focus, and the checkbox in it is only for the mouse. */
const itemOf = (id: string): HTMLElement | undefined =>
  [...(viewport.value?.querySelectorAll<HTMLElement>('li') ?? [])].find(
    (row) => row.dataset.row === id,
  )

/** Draws the row, scrolls it into sight and gives it the focus. */
async function focusRow(index: number): Promise<void> {
  const row = rows.value[Math.min(Math.max(index, 0), rows.value.length - 1)]
  if (!row) return
  current.value = row.id
  await nextTick()
  const item = itemOf(row.id)
  item?.scrollIntoView({ block: 'nearest' })
  item?.focus()
}

// A change can remove the row that has the focus: committed, or discarded.
watch(
  rows,
  async (now, before) => {
    const focused = document.activeElement
    if (!(focused instanceof HTMLElement) || !viewport.value?.contains(focused)) return
    const id = focused.closest('li')?.dataset.row
    if (id === undefined || now.some((row) => row.id === id)) return
    const index = before.findIndex((row) => row.id === id)
    await nextTick()
    if (document.activeElement === document.body) await focusRow(index)
  },
  { flush: 'pre' },
)

const label = (change: GitChange): string =>
  fileLabel(props.project.root, change.path, change.originalPath, changeWord(change))

const folderLabel = (row: FolderRow): string =>
  t('git.changes.folderLabel', { name: row.name, count: row.changes.length })

function hint(change: GitChange): string {
  const path = belowRoot(props.project.root, change.path)
  const before = change.originalPath
  const from = before === null ? '' : `${belowRoot(props.project.root, before)} → `
  return `${from}${path} (${changeWord(change)})`
}

/** What IDE-33 shows beside the editor. */
function show({ path, originalPath }: GitChange): void {
  diffs.openDiff({ kind: 'working-tree', projectId: props.project.id, path, originalPath })
}

function choose(index: number, row: ChangeRow): void {
  void focusRow(index)
  if (row.kind === 'file') show(row.change)
  else folders.toggle(props.project.id, row.top)
}

// Once for each folder that is drawn: the row reads it three times, and a walk over the changes
// below a folder is not cheap in a big repository (IDE-187).
const checkStates = computed(() =>
  folderCheckStates(
    drawn.value.map(({ row }) => row),
    (change) => git.isChecked(props.project.id, change),
  ),
)
const stateOf = (row: FolderRow): ReturnType<typeof folderCheckState> =>
  checkStates.value.get(row.id) ??
  folderCheckState(row.changes, (change) => git.isChecked(props.project.id, change))

function onToggle(event: Event, change: GitChange): void {
  if (event.target instanceof HTMLInputElement) {
    git.setChecked(props.project.id, change.path, event.target.checked)
  }
}

/** Checks or unchecks every file below the folder that can be checked. */
function onToggleFolder(event: Event, row: FolderRow): void {
  if (!(event.target instanceof HTMLInputElement)) return
  for (const change of row.changes) {
    if (isCheckable(change)) git.setChecked(props.project.id, change.path, event.target.checked)
  }
}

/** Space on the row: checks or unchecks it, or every file below a folder. */
function toggleRow(row: ChangeRow): void {
  if (row.kind === 'file') {
    if (isCheckable(row.change)) {
      git.setChecked(props.project.id, row.change.path, !git.isChecked(props.project.id, row.change))
    }
    return
  }
  const state = stateOf(row)
  if (state.disabled) return
  for (const change of row.changes) {
    if (isCheckable(change)) git.setChecked(props.project.id, change.path, !state.checked)
  }
}

/** The state of a row for `aria-checked`: a folder with some files checked is `mixed`. */
function ariaChecked(row: ChangeRow): 'true' | 'false' | 'mixed' {
  if (row.kind === 'file') return git.isChecked(props.project.id, row.change) ? 'true' : 'false'
  const state = stateOf(row)
  return state.indeterminate ? 'mixed' : state.checked ? 'true' : 'false'
}

/**
 * The checkbox is for the mouse: the focus goes to the tree item, where the keys are. One that
 * must not be checked stays as it is.
 */
function onCheckboxClick(event: Event, index: number, row: ChangeRow): void {
  const possible = row.kind === 'file' ? isCheckable(row.change) : !stateOf(row).disabled
  if (!possible) event.preventDefault()
  void focusRow(index)
}

async function discard(change: GitChange): Promise<void> {
  const index = rows.value.findIndex((each) => each.id === change.path)
  const hadFocus = viewport.value?.contains(document.activeElement) ?? false
  const discarded = await git.discard(props.project.id, change.path)
  if (!discarded || !hadFocus) return
  await nextTick()
  // Not if the user has gone elsewhere in the meantime.
  const focused = document.activeElement
  if (focused === document.body || viewport.value?.contains(focused)) await focusRow(index)
}

/**
 * "Verwerfen" on a folder: every change below it that can be discarded, with one question
 * (IDE-193).
 */
async function discardFolder(row: FolderRow): Promise<void> {
  await discardMany(row.changes.filter(isDiscardable), row.name, row.id)
}

/** "Ausgewählte verwerfen": the checked changes, with one question (IDE-193). */
async function discardSelected(change: GitChange): Promise<void> {
  const files = selectionToDiscard(git.checkedChanges(props.project.id), change)
  await discardMany(files, t('git.discard.selection'), change.path)
}

/** The focus goes to where the row `rowId` was, as after a single discard. */
async function discardMany(files: GitChange[], name: string, rowId: string): Promise<void> {
  if (files.length === 0) return
  const index = rows.value.findIndex((each) => each.id === rowId)
  const hadFocus = viewport.value?.contains(document.activeElement) ?? false
  const discarded = await git.discardMany(
    props.project.id,
    files.map((change) => change.path),
    name,
  )
  if (!discarded || !hadFocus) return
  await nextTick()
  const focused = document.activeElement
  if (focused === document.body || viewport.value?.contains(focused)) await focusRow(index)
}

/** What a menu is for: a file with its change, or a folder (no change). */
interface MenuTarget {
  /** The `ChangeRow.id` of the row. */
  id: string
  path: string
  change: GitChange | null
  /** For a folder: what could be discarded below it. */
  below: GitChange[]
}

type MenuAction = 'discard' | 'discard-selected' | 'discard-folder' | 'ignore' | 'resolve'

/** The open context menu. */
const menu = ref<({ x: number; y: number } & MenuTarget) | null>(null)

function itemsFor({ path, change, below }: MenuTarget): { action: MenuAction; label: string; key?: string }[] {
  const items: { action: MenuAction; label: string; key?: string }[] = []
  if (change === null && below.length > 0) {
    items.push({
      action: 'discard-folder',
      label: t('git.discard.folder'),
      key: shortcutKeys('discardChange'),
    })
  }
  // A conflict is not discarded: it is solved in the file, and then marked as solved.
  if (change?.kind === 'conflicted' && change.repository === null) {
    items.push({ action: 'resolve', label: t('git.conflicts.markResolved') })
  }
  if (change && isDiscardable(change)) {
    items.push({ action: 'discard', label: t('git.changes.discard'), key: shortcutKeys('discardChange') })
    // Several checked, this one among them: all of them with one question (IDE-193).
    if (selectionToDiscard(git.checkedChanges(props.project.id), change).length > 0) {
      items.push({ action: 'discard-selected', label: t('git.discard.selected') })
    }
  }
  if (ignores.canIgnore(props.project.id, path)) {
    items.push({ action: 'ignore', label: t('git.changes.ignore') })
  }
  return items
}

const menuItems = computed(() => (menu.value ? itemsFor(menu.value) : []))

function openMenu(row: ChangeRow, x: number, y: number): void {
  const target: MenuTarget =
    row.kind === 'file'
      ? { id: row.id, path: row.change.path, change: row.change, below: [] }
      : {
          id: row.id,
          path: childPath(props.project.root, row.key),
          change: null,
          below: row.changes.filter(isDiscardable),
        }
  if (itemsFor(target).length === 0) return
  current.value = row.id
  menu.value = { x, y, ...target }
}

function closeMenu(back: boolean): void {
  const id = menu.value?.id
  menu.value = null
  if (back && id !== undefined) void nextTick(() => itemOf(id)?.focus())
}

function chooseMenuItem(action: MenuAction): void {
  const target = menu.value
  if (!target) return
  closeMenu(true)
  if (action === 'discard' && target.change) {
    const { change } = target
    void nextTick(() => discard(change))
  } else if (action === 'discard-selected' && target.change) {
    const { change } = target
    void nextTick(() => discardSelected(change))
  } else if (action === 'discard-folder') {
    const row = rows.value.find((each) => each.id === target.id)
    if (row?.kind === 'folder') void nextTick(() => discardFolder(row))
  } else if (action === 'resolve' && target.change) {
    const { path } = target.change
    void nextTick(() => conflicts.markResolved(props.project.id, path))
  } else if (action === 'ignore') void nextTick(() => ignores.add(props.project.id, target.path))
}

// The menu goes with its row.
watch(rows, (now) => {
  if (menu.value && !now.some((row) => row.id === menu.value?.id)) menu.value = null
})

function onKeydown(event: KeyboardEvent, index: number, row: ChangeRow): void {
  const action = treeKey(event)
  if (action === null) return
  // A bare Backspace discards nothing: only Delete and ⌘⌫ do.
  if (action === 'delete' && event.key === 'Backspace' && !mainKey(event)) return
  const file = row.kind === 'file' ? row.change : null

  if (action === 'delete') {
    if (!event.repeat) {
      if (file && isDiscardable(file)) void discard(file)
      else if (row.kind === 'folder') void discardFolder(row)
    }
  } else if (action === 'menu') {
    const box = itemOf(row.id)?.getBoundingClientRect()
    openMenu(row, (box?.left ?? 0) + 16, box?.bottom ?? 0)
  } else if (action === 'space') toggleRow(row)
  else if (action === 'next') void focusRow(index + 1)
  else if (action === 'previous') void focusRow(index - 1)
  else if (action === 'first') void focusRow(0)
  else if (action === 'last') void focusRow(rows.value.length - 1)
  else if (action === 'right') {
    if (row.kind !== 'folder') return
    // Open it; on an open one, go to its first row.
    if (row.expanded) void focusRow(index + 1)
    else folders.setExpanded(props.project.id, row.top, true)
  } else if (action === 'left') {
    if (row.kind === 'folder' && row.expanded) folders.setExpanded(props.project.id, row.top, false)
    else if (row.parent !== null) void focusRow(rows.value.findIndex((each) => each.id === row.parent))
    else return
  } else if (action === 'enter') {
    if (file) show(file)
    else if (row.kind === 'folder') folders.toggle(props.project.id, row.top)
  } else return
  event.preventDefault()
}

</script>

<template>
  <div
    ref="viewport"
    class="viewport"
    :style="{ minHeight: `${Math.min(rows.length, 3) * rowHeight}px` }"
    @scroll.passive="virtual.onScroll"
  >
    <!-- One flat list of the rows in sight: the levels are `aria-level`, not nested lists. -->
    <ul
      class="rows"
      role="tree"
      :aria-label="t('git.changes.treeLabel')"
      :style="{ height: `${rows.length * rowHeight}px` }"
    >
      <li
        v-for="{ index, row } in drawn"
        :key="row.id"
        class="row"
        :class="row.kind === 'file' ? `row--${row.change.kind}` : 'row--folder'"
        :style="{ top: `${index * rowHeight}px`, '--level': row.level }"
        role="treeitem"
        :data-row="row.id"
        :data-path="row.kind === 'file' ? row.change.path : undefined"
        :data-dir="row.kind === 'folder' ? row.key : undefined"
        :title="row.kind === 'file' ? hint(row.change) : row.key"
        :aria-level="row.level"
        :aria-posinset="row.position"
        :aria-setsize="row.setSize"
        :aria-expanded="row.kind === 'folder' ? row.expanded : undefined"
        :aria-checked="ariaChecked(row)"
        :aria-disabled="
          (row.kind === 'file' ? !isCheckable(row.change) : stateOf(row).disabled) ? true : undefined
        "
        :aria-label="row.kind === 'file' ? label(row.change) : folderLabel(row)"
        :tabindex="index === currentIndex ? 0 : -1"
        @focusin="current = row.id"
        @keydown.self="onKeydown($event, index, row)"
        @contextmenu.prevent="openMenu(row, $event.clientX, $event.clientY)"
      >
        <span class="chevron" aria-hidden="true" data-chevron>{{
          row.kind !== 'folder' ? '' : row.expanded ? '▾' : '▸'
        }}</span>
        <!-- For the mouse only: the tree item has the focus, and says "checked" itself. -->
        <input
          v-if="row.kind === 'file'"
          type="checkbox"
          :checked="git.isChecked(project.id, row.change)"
          tabindex="-1"
          aria-hidden="true"
          @click="onCheckboxClick($event, index, row)"
          @change="onToggle($event, row.change)"
        />
        <input
          v-else
          type="checkbox"
          :checked="stateOf(row).checked"
          :indeterminate="stateOf(row).indeterminate"
          tabindex="-1"
          aria-hidden="true"
          @click="onCheckboxClick($event, index, row)"
          @change="onToggleFolder($event, row)"
        />
        <!-- For the mouse. The keyboard uses Enter on the checkbox. -->
        <div class="file" @mousedown.prevent @click="choose(index, row)">
          <FileIcon
            v-if="row.kind === 'file'"
            kind="file"
            :name="nameOf(row.change.path)"
            :tone="row.change.kind"
          />
          <FileIcon v-else kind="folder" :name="row.name" :expanded="row.expanded" />
          <span class="name" data-name>{{
            row.kind === 'file' ? nameOf(row.change.path) : row.name
          }}</span>
          <span
            v-if="row.kind === 'file' && row.change.partlyStaged"
            class="partial"
            aria-hidden="true"
            data-partial
            >{{ t('git.change.partlyStagedMark') }}</span
          >
          <span
            v-if="row.kind === 'file'"
            class="letter"
            :title="changeWord(row.change)"
            aria-hidden="true"
            data-letter
            >{{ changeLetter(row.change.kind) }}</span
          >
        </div>
      </li>
    </ul>
    <ContextMenu
      v-if="menu"
      :label="t('git.menuLabel', { name: nameOf(menu.path) })"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
      @choose="chooseMenuItem"
      @close="closeMenu"
    />
  </div>
</template>

<style scoped>
/* Takes what its rows need, and gives way when the area is full. */
.viewport {
  flex: 0 1 auto;
  overflow: hidden auto;
}

.rows {
  position: relative;
  margin: 0;
  padding: 0;
  list-style: none;
  user-select: none;
}

.row {
  position: absolute;
  right: 0;
  left: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: var(--row-height);
  /* One step in for each level of the tree; `--level` is set on the row, from 1. */
  padding: 0 var(--space-3) 0 calc(var(--space-3) + (var(--level, 1) - 1) * var(--space-4));
  /* Cut, not run into the next row, if a style sheet of the user asks for more line height (IDE-175). */
  overflow: hidden;
  white-space: nowrap;
}

.row:hover {
  background: var(--color-hover);
}

.row:focus-within {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
}

/* The tree item has the focus (it is not the checkbox in it any more). */
.row:focus-visible {
  outline-offset: var(--focus-offset-inset);
}

input {
  flex: none;
  margin: 0;
  accent-color: var(--color-accent);
}

input[aria-disabled='true'] {
  opacity: 0.4;
}

.file {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: var(--space-15);
  min-width: 0;
  cursor: pointer;
}

/* The row's gap spaces the icon from the name. */
.file :deep(.file-icon) {
  margin-right: 0;
}

/* Takes the room, so that the letter stands at the right edge. */
.name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Where the chevron of a folder is; a file has the room empty, so the checkboxes line up. */
.chevron {
  flex: none;
  width: 14px;
  color: var(--color-text-muted);
}

.row--deleted .name {
  text-decoration: line-through;
}

.letter {
  flex: none;
  width: 1ch;
  color: var(--color-git-modified);
  font-weight: 600;
  text-align: center;
}

/* Staged in part: the half-filled circle sits next to the letter, the words are in the title. */
.partial {
  flex: none;
  color: var(--color-text-muted);
}

.row--added .letter {
  color: var(--color-git-added);
}

.row--deleted .letter,
.row--conflicted .letter {
  color: var(--color-error);
}
</style>
