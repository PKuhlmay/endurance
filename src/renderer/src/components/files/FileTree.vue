<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { NewEntryKind } from '../../../../shared/files'
import type { Project } from '../../../../shared/projects'
import { t } from '../../i18n'
import { useFilesStore, type FilesState, type TreeRow } from '../../stores/files'
import { useGitIgnoreStore } from '../../stores/git-ignore'
import { useGitMarkersStore } from '../../stores/git-markers'
import GitMarker from '../git/GitMarker.vue'
import ContextMenu from './ContextMenu.vue'
import FileIcon from './FileIcon.vue'
import NameField from './NameField.vue'
import { pathKinds, pathMenuItems, pathTargetOf, type PathMenuAction } from './path-menu'
import { mainKey, otherKey, shortcutLabel } from '../../platform'
import { fileManagerName } from '../../platform'

/** The tree of one project, with the keys of a tree view and a context menu. */
const props = defineProps<{
  project: Project
  /** The state of this project in the files store. */
  state: FilesState
  active: boolean
}>()

const files = useFilesStore()
const markers = useGitMarkersStore()
const gitIgnore = useGitIgnoreStore()
const tree = useTemplateRef<HTMLElement>('tree')

/** A row of the tree, or the row that holds the name field of a new entry. */
type Line = { key: string; row: TreeRow } | { key: string; row: null; level: number }

const lines = computed((): Line[] => {
  const result: Line[] = props.state.rows.map((row) => ({ key: row.path, row }))
  const { edit } = props.state
  if (edit?.type === 'create') {
    const index = props.state.rows.findIndex((row) => row.path === edit.folder)
    const level = (props.state.rows[index]?.level ?? 0) + 1
    result.splice(index + 1, 0, { key: `new ${edit.kind} ${edit.folder}`, row: null, level })
  }
  return result
})

const isRenaming = (row: TreeRow): boolean =>
  props.state.edit?.type === 'rename' && props.state.edit.path === row.path

const ignored = (row: TreeRow): boolean => markers.isIgnored(props.project.id, row.path)

function description(row: TreeRow): string | undefined {
  if (row.kind === 'unavailable') {
    return row.link
      ? t('files.tree.brokenLink', { name: row.name })
      : t('files.tree.unreadable', { name: row.name })
  }
  if (props.state.unreadable.has(row.path)) return t('files.tree.unreadable', { name: row.name })
  const note = row.link ? t('files.tree.link', { name: row.name }) : undefined
  // Not only by color: the name says it for screen readers, and the tooltip too.
  return ignored(row) ? t('files.tree.ignored', { text: note ?? row.name }) : note
}

const rowElement = (path: string): HTMLElement | undefined =>
  [...(tree.value?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].find(
    (element) => element.dataset.path === path,
  )

function focusRow(path: string | null | undefined): void {
  if (path) rowElement(path)?.focus()
}

// A change can remove or move what has the focus: a row deleted from outside, the name field.
watch(
  lines,
  async () => {
    const focused = document.activeElement
    if (!(focused instanceof HTMLElement) || !tree.value?.contains(focused)) return
    await nextTick()
    if (document.activeElement !== document.body) return
    if (focused.isConnected) focused.focus()
    else focusRow(props.state.current)
  },
  { flush: 'pre' },
)

function toggle(row: TreeRow): void {
  if (row.expanded) files.collapse(props.project.id, row.path)
  else void files.expand(props.project.id, row.path)
}

/** A click or Enter: opens a file, opens or closes a folder. */
function activate(row: TreeRow): void {
  if (row.kind === 'folder') toggle(row)
  else if (row.kind === 'file') files.open(props.project.id, row.path)
}

async function trash(row: TreeRow): Promise<void> {
  await files.trash(props.project.id, row.path)
  await nextTick()
  // Not if the user has gone elsewhere in the meantime.
  const focused = document.activeElement
  if (focused === document.body || tree.value?.contains(focused)) focusRow(props.state.current)
}

type MenuAction =
  | 'new-file'
  | 'new-folder'
  | 'rename'
  | 'trash'
  | 'reveal'
  | 'ignore'
  | PathMenuAction

/** The open context menu. `row` is null for the project folder itself. */
const menu = ref<{ x: number; y: number; row: TreeRow | null } | null>(null)

const menuItems = computed(() => {
  const items: { action: MenuAction; label: string; key?: string; disabled?: boolean }[] = [
    { action: 'new-file', label: t('files.tree.menu.newFile') },
    { action: 'new-folder', label: t('files.tree.menu.newFolder') },
    { action: 'reveal', label: t('files.tree.menu.reveal', { manager: fileManagerName() }) },
    ...pathMenuItems(
      menu.value?.row ? pathTargetOf(menu.value.row.kind === 'file', menu.value.row.name) : 'project',
    ),
  ]
  if (menu.value?.row) {
    items.push(
      { action: 'rename', label: t('files.tree.menu.rename'), key: 'F2' },
      { action: 'trash', label: t('files.tree.menu.trash'), key: shortcutLabel('⌘⌫') },
    )
    // IDE-85: for what git neither tracks nor ignores; greyed out for the rest.
    items.push({
      action: 'ignore',
      label: t('files.tree.menu.ignore'),
      disabled: !gitIgnore.canIgnore(props.project.id, menu.value.row.path),
    })
  }
  return items
})

function openMenu(row: TreeRow | null, x: number, y: number): void {
  if (props.state.status !== 'ready') return
  if (row) files.select(props.project.id, row.path)
  menu.value = { x, y, row }
}

function openMenuAt(event: MouseEvent, row: TreeRow | null): void {
  openMenu(row, event.clientX, event.clientY)
}

function closeMenu(back: boolean): void {
  const row = menu.value?.row
  menu.value = null
  if (back) void nextTick(() => focusRow(row?.path ?? props.state.current))
}

watch(
  () => props.active,
  (active) => {
    if (!active) menu.value = null
  },
)

/** Where "new" goes from a row: into a folder, or next to anything else. */
const folderFor = (row: TreeRow | null): string => {
  if (row === null) return props.project.root
  return row.kind === 'folder' ? row.path : row.parent
}

function startCreate(row: TreeRow | null, kind: NewEntryKind): void {
  files.startCreate(props.project.id, folderFor(row), kind)
}

function choose(action: MenuAction): void {
  const row = menu.value?.row ?? null
  menu.value = null
  if (action === 'new-file') startCreate(row, 'file')
  else if (action === 'new-folder') startCreate(row, 'folder')
  else if (action === 'reveal') {
    void files.showInFinder(props.project.id, row?.path ?? props.project.root)
    // The Finder takes the focus away; the tree gets it back, on the row that was chosen.
    void nextTick(() => focusRow(row?.path ?? props.state.current))
  }
  else if (action === 'copy-path' || action === 'copy-absolute-path') {
    void files.copyPath(props.project.id, row?.path ?? props.project.root, pathKinds[action])
    void nextTick(() => focusRow(row?.path ?? props.state.current))
  }
  else if (action === 'open-in-browser') {
    if (row) void files.openInBrowser(props.project.id, row.path)
    // The browser takes the focus away; the tree gets it back, on the row that was chosen.
    void nextTick(() => focusRow(row?.path ?? props.state.current))
  }
  else if (row && action === 'rename') files.startRename(props.project.id, row.path)
  else if (row && action === 'ignore') {
    focusRow(row.path)
    void gitIgnore.add(props.project.id, row.path)
  } else if (row) {
    focusRow(row.path)
    void trash(row)
  }
}

/** The keys of a tree view, and those for renaming and deleting. */
function onKeydown(event: KeyboardEvent, row: TreeRow): void {
  if (otherKey(event) || event.altKey) return
  const { key } = event
  const isDelete = key === 'Delete' || key === 'Backspace'
  // Everything else with ⌘ belongs to the app and its menu.
  if (mainKey(event) && !isDelete) return

  const { rows } = props.state
  const index = rows.findIndex((each) => each.path === row.path)
  if (isDelete) void trash(row)
  else if (key === 'F2' || (key === 'F6' && event.shiftKey)) {
    files.startRename(props.project.id, row.path)
  } else if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) {
    const box = rowElement(row.path)?.getBoundingClientRect()
    openMenu(row, (box?.left ?? 0) + 24, box?.bottom ?? 0)
  } else if (key === 'ArrowDown') focusRow(rows[index + 1]?.path)
  else if (key === 'ArrowUp') focusRow(rows[index - 1]?.path)
  else if (key === 'Home') focusRow(rows[0]?.path)
  else if (key === 'End') focusRow(rows.at(-1)?.path)
  else if (key === 'ArrowRight') {
    if (row.expanded) {
      const next = rows[index + 1]
      if (next?.parent === row.path) focusRow(next.path)
    } else if (row.kind === 'folder') toggle(row)
  } else if (key === 'ArrowLeft') {
    if (row.expanded) toggle(row)
    else focusRow(row.parent)
  } else if (key === 'Enter' || key === ' ') activate(row)
  else return
  event.preventDefault()
}

const indent = (level: number): { paddingLeft: string } => ({
  paddingLeft: `${12 + (level - 1) * 16}px`,
})

defineExpose({
  /** Opens the name field next to the selected row, or in the project folder without one. */
  create(kind: NewEntryKind): void {
    startCreate(props.state.rows.find((row) => row.path === props.state.selected) ?? null, kind)
  },
  /** Expands the folders above the file, then selects it, focuses it and scrolls it into view. */
  async reveal(path: string): Promise<void> {
    await files.reveal(props.project.id, path)
    await nextTick()
    const element = rowElement(path)
    element?.focus()
    element?.scrollIntoView({ block: 'nearest' })
  },
})
</script>

<template>
  <div class="scroll">
    <p v-if="state.status === 'unreachable'" class="hint" role="status">
      {{ t('files.tree.unreachable') }}
    </p>
    <p
      v-else-if="state.status === 'ready' && lines.length === 0"
      class="hint"
      role="status"
    >
      {{ t('files.tree.empty') }}
    </p>
    <ul
      ref="tree"
      class="tree"
      role="tree"
      data-files-tree
      :aria-label="t('files.tree.label', { project: project.name })"
      @contextmenu.prevent="openMenuAt($event, null)"
    >
      <template v-for="line in lines" :key="line.key">
        <li
          v-if="line.row"
          class="row"
          :class="{
            'row--selected': line.row.path === state.selected,
            'row--unavailable': line.row.kind === 'unavailable',
          }"
          role="treeitem"
          :data-path="line.row.path"
          :data-ignored="ignored(line.row) ? '' : undefined"
          :style="indent(line.row.level)"
          :title="description(line.row) ?? line.row.name"
          :tabindex="line.row.path === state.current ? 0 : -1"
          :aria-label="description(line.row)"
          :aria-level="line.row.level"
          :aria-posinset="line.row.position"
          :aria-setsize="line.row.setSize"
          :aria-selected="line.row.path === state.selected"
          :aria-expanded="line.row.kind === 'folder' ? line.row.expanded : undefined"
          :aria-disabled="line.row.kind === 'unavailable' ? true : undefined"
          @focus="files.select(project.id, line.row.path)"
          @click="activate(line.row)"
          @keydown="onKeydown($event, line.row)"
          @contextmenu.prevent.stop="openMenuAt($event, line.row)"
        >
          <span class="chevron" aria-hidden="true">{{
            line.row.kind !== 'folder' ? '' : line.row.expanded ? '▾' : '▸'
          }}</span>
          <FileIcon
            :kind="line.row.kind"
            :name="line.row.name"
            :expanded="line.row.expanded"
          />
          <NameField
            v-if="isRenaming(line.row)"
            :label="t('files.tree.newName', { name: line.row.name })"
            :initial="line.row.name"
            :keeps-extension="line.row.kind !== 'folder'"
            :error="state.editError"
            @submit="files.submitEdit(project.id, $event)"
            @cancel="files.cancelEdit(project.id)"
          />
          <template v-else>
            <span class="name" data-name>{{ line.row.name }}</span>
            <span v-if="line.row.link" class="mark" aria-hidden="true">↗</span>
            <span v-if="state.unreadable.has(line.row.path)" class="mark" aria-hidden="true">
              {{ t('files.tree.unreadableMark') }}
            </span>
            <GitMarker
              :project-id="project.id"
              :path="line.row.path"
              :folder="line.row.kind === 'folder' && !line.row.link"
            />
          </template>
        </li>
        <li
          v-else-if="state.edit?.type === 'create'"
          class="row"
          role="treeitem"
          :style="indent(line.level)"
          :aria-level="line.level"
        >
          <span class="chevron" aria-hidden="true">{{
            state.edit.kind === 'folder' ? '▸' : ''
          }}</span>
          <FileIcon :kind="state.edit.kind" name="" :expanded="false" />
          <NameField
            :label="
              state.edit.kind === 'folder' ? t('files.tree.newFolderName') : t('files.tree.newFileName')
            "
            initial=""
            :keeps-extension="false"
            :error="state.editError"
            @submit="files.submitEdit(project.id, $event)"
            @cancel="files.cancelEdit(project.id)"
          />
        </li>
      </template>
    </ul>
    <ContextMenu
      v-if="menu"
      :label="t('files.tree.menu.label', { name: menu.row?.name ?? project.name })"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
      @choose="choose"
      @close="closeMenu"
    />
  </div>
</template>

<style scoped>
.scroll {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
}

/* Fills the panel, and keeps room below the last row: a right click there means the project
   folder. */
.tree {
  flex: 1 0 auto;
  margin: 0;
  padding: 0 0 28px;
  list-style: none;
  user-select: none;
}

.row {
  display: flex;
  align-items: flex-start;
  min-height: 26px;
  padding-right: 12px;
  line-height: 26px;
  white-space: nowrap;
  cursor: pointer;
}

.row:hover {
  background: var(--color-rail);
}

.row--selected,
.row--selected:hover {
  background: var(--color-selection);
}

.row:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.row--unavailable {
  color: var(--color-text-muted);
  cursor: default;
}

.chevron {
  flex: none;
  width: 14px;
}

.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* A file that git lists has the color of its letter, GitMarker.vue, on its name. */
.row:has(> [data-git]) > .name {
  color: var(--color-git-modified);
}

.row:has(> [data-git='added']) > .name {
  color: var(--color-git-added);
}

.row:has(> [data-git='deleted']) > .name,
.row:has(> [data-git='conflicted']) > .name {
  color: var(--color-error);
}

/* What git ignores is dimmed, but stays in the tree, and can be opened and unfolded. */
.row[data-ignored] > .name,
.row[data-ignored] > .chevron {
  color: var(--color-git-ignored);
}

.row--selected:has(> [data-git]) > .name {
  font-weight: 500;
}

.mark {
  flex: none;
  margin-left: 6px;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.hint {
  margin: 0;
  padding: 8px 12px;
  color: var(--color-text-muted);
}
</style>
