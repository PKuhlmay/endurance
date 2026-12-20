import { defineStore } from 'pinia'
import {
  computed,
  markRaw,
  onScopeDispose,
  reactive,
  ref,
  shallowReactive,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue'
import {
  childPath,
  isAtOrBelowPath,
  parentPath,
  type EntryKind,
  type FileEntry,
  type FileFailure,
  type FileResult,
  type NewEntryKind,
  type PathKind,
  type TrashResult,
} from '../../../shared/files'
import { baseName as nameOf, inRootSpelling } from '../../../shared/paths'
import type { Project } from '../../../shared/projects'
import type { ProjectView } from '../../../shared/state'
import { isExpandable, maxOpenFolders, type ExpandPolicy } from '../files/expand-all'
import { foldersToKeep, inBatches, restoreBatch, restoreLevels } from '../files/saved-folders'
import { t } from '../i18n'
import { useEditorStore, type TabInTheWay } from './editor'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'
import { useSearchStore } from './search'
import { fileManagerName } from '../platform'
import { isPageHidden, refreshOnFocus } from '../while-visible'

/** One visible line of the tree. */
export interface TreeRow {
  /** Built from the project's root and the names below it. */
  path: string
  parent: string
  name: string
  kind: EntryKind
  link: boolean
  /** 1 for what lies directly in the project folder. */
  level: number
  /** Among the entries of its folder, from 1. */
  position: number
  setSize: number
  /** Only ever true for folders. */
  expanded: boolean
}

/** The name field in the tree. */
export type TreeEdit =
  | { type: 'create'; folder: string; kind: NewEntryKind }
  | { type: 'rename'; path: string }

export interface FilesState {
  /** What the tree shows, top to bottom. */
  readonly rows: TreeRow[]
  /** "unreachable": the project folder cannot be listed any more. */
  status: 'loading' | 'ready' | 'unreachable'
  /** Folders that could not be listed. */
  unreadable: Set<string>
  /** The row chosen last. It may be gone or hidden by now, see `current`. */
  selected: string | null
  /** The row that has the focus of the tree: the selected one, or the closest one to it. */
  readonly current: string | null
  edit: TreeEdit | null
  /** Why the name in the name field cannot be used, in German. */
  editError: string | null
  /** Why the last operation failed, in German. */
  error: string | null
  /** "Alle aufklappen" (IDE-87) is still opening folders. */
  expanding: boolean
  /**
   * A harmless note of the last operation, in German: what "Alle aufklappen" says when it ended
   * early, that a path was copied, that a path is in the `.gitignore` already (IDE-195).
   */
  notice: string | null
  /** Where the last operation was started, and so where `error` and `notice` are shown. */
  origin: ErrorOrigin
}

/** The file tree, or the editor area (its tabs, its "Im Browser öffnen"). */
export type ErrorOrigin = 'tree' | 'editor'

/** What the store keeps for one project, beyond what the UI reads. */
interface Tree {
  project: Project
  view: FilesState
  /** The entries of the project folder and of every expanded folder that has answered. */
  listings: Map<string, FileEntry[]>
  expanded: Set<string>
  /** The unfolded folders that are kept across restarts (IDE-196), as long as they are unfolded. */
  saved: ComputedRef<string[]>
  /** While above 0, `view.rows` stays as it is, see `loadAll`. */
  holds: Ref<number>
  /** The newest request for each folder; the answers to older ones are dropped. */
  requests: Map<string, Promise<void>>
  submitting: boolean
  /** Counts the runs of "Alle aufklappen" and "Alle zuklappen"; a run ends when it is not the newest. */
  bulk: number
}

type Operation = 'create' | 'rename' | 'trash' | 'reveal' | 'open'

/** What went wrong when an operation failed for a reason that the main process does not name. */
const failedMessages: Record<Operation, (name: string) => string> = {
  create: (name) => t('files.error.createFailed', { name }),
  rename: (name) => t('files.error.renameFailed', { name }),
  trash: (name) => t('files.error.trashFailed', { name }),
  reveal: (name) => t('files.error.revealFailed', { name, manager: fileManagerName() }),
  open: (name) => t('files.error.openFailed', { name }),
}

function messageFor(operation: Operation, reason: FileFailure, name: string): string {
  switch (reason) {
    case 'exists':
      return t('files.error.exists', { name })
    case 'invalid-name':
      return t('files.error.invalidName', { name })
    case 'missing':
      return operation === 'create'
        ? t('files.error.folderGone')
        : t('files.error.gone', { name })
    case 'denied':
      return t('files.error.denied')
    case 'failed':
      return failedMessages[operation](name)
  }
}


function sameRows(known: TreeRow[], rows: TreeRow[]): boolean {
  return (
    known.length === rows.length &&
    known.every((row, index) => {
      const other = rows[index]
      return (
        row.path === other?.path &&
        row.kind === other.kind &&
        row.link === other.link &&
        row.level === other.level &&
        row.position === other.position &&
        row.setSize === other.setSize &&
        row.expanded === other.expanded
      )
    })
  )
}

function sameEntries(known: FileEntry[] | undefined, entries: FileEntry[]): boolean {
  return (
    known !== undefined &&
    known.length === entries.length &&
    known.every((entry, index) => {
      const other = entries[index]
      return entry.name === other?.name && entry.kind === other.kind && entry.link === other.link
    })
  )
}

const inTheWayMessage = ({ path }: TabInTheWay): string =>
  t('files.error.unsavedInEditor', { name: nameOf(path) })

function rowsOf(
  listings: Map<string, FileEntry[]>,
  expanded: Set<string>,
  folder: string,
  level: number,
  rows: TreeRow[],
): TreeRow[] {
  const entries = listings.get(folder) ?? []
  entries.forEach((entry, index) => {
    const path = childPath(folder, entry.name)
    const open = entry.kind === 'folder' && expanded.has(path)
    rows.push({
      path,
      parent: folder,
      name: entry.name,
      kind: entry.kind,
      link: entry.link,
      level,
      position: index + 1,
      setSize: entries.length,
      expanded: open,
    })
    if (open) rowsOf(listings, expanded, path, level + 1, rows)
  })
  return rows
}

/** The selected row if it is there, else the closest folder above it, else the first row. */
function focusRow(
  rows: TreeRow[],
  paths: Set<string>,
  selected: string | null,
  root: string,
): string | null {
  for (let path = selected; path !== null && path !== root; path = parentPath(path)) {
    if (paths.has(path)) return path
    if (parentPath(path) === path) break
  }
  return rows[0]?.path ?? null
}

/** Whether the tree shows what is in the folder, so that it has to be kept up to date. */
function isShown(tree: Tree, folder: string): boolean {
  if (folder === tree.project.root) return true
  return tree.expanded.has(folder) && isShown(tree, parentPath(folder))
}

function createTree(project: Project): Tree {
  // Shallow: the arrays are replaced as a whole, and 5,000 entries must not become 5,000 proxies.
  const listings = shallowReactive(new Map<string, FileEntry[]>())
  const expanded = reactive(new Set<string>())
  const holds = ref(0)
  let last: TreeRow[] = []
  const rows = computed(() => {
    if (holds.value > 0) return last
    const now = rowsOf(listings, expanded, project.root, 1, [])
    // The same rows are not news: whoever draws them is not told.
    if (!sameRows(last, now)) last = now
    return last
  })
  // Built when the rows change, not when the selection does (every arrow key).
  const rowPaths = computed(() => new Set(rows.value.map((row) => row.path)))
  const current = computed((): string | null =>
    focusRow(rows.value, rowPaths.value, view.selected, project.root),
  )
  const view: FilesState = reactive({
    rows,
    status: 'loading' as FilesState['status'],
    unreadable: new Set<string>(),
    selected: null as string | null,
    current,
    edit: null as TreeEdit | null,
    editError: null as string | null,
    error: null as string | null,
    expanding: false,
    notice: null as string | null,
    origin: 'tree' as ErrorOrigin,
  })
  return {
    project,
    view,
    listings,
    expanded,
    // Not rebuilt for a change of anything else: it is read for every report of the state.
    saved: computed(() => foldersToKeep(expanded, project.root)),
    holds,
    requests: markRaw(new Map()),
    submitting: false,
    bulk: 0,
  }
}

/** The file trees of the open projects. */
export const useFilesStore = defineStore('files', () => {
  const trees = new Map<FilesState, Tree>()
  const copiedPaths = ref(0)
  /**
   * The projects whose view has been brought back (IDE-196). Only these report their unfolded
   * folders: before, the tree is still empty, and reporting that would replace what was saved.
   * Plain `has` on a reactive set, so that a report notices the day a project is added.
   */
  const restored = shallowReactive(new Set<string>())
  const states = createProjectStates((project) => {
    const tree = createTree(project)
    trees.set(tree.view, tree)
    onScopeDispose(() => {
      trees.delete(tree.view)
      restored.delete(project.id)
    })
    // After a reload of the page, the main process may still watch folders from before.
    void window.endurance.files.release(project.id, project.root).catch(console.error)
    void load(tree, project.root)
    void restoreView(tree)
    return tree.view
  })

  function treeOf(projectId: string): Tree | undefined {
    const view = states.of(projectId)
    return view && trees.get(view)
  }

  /** Whether the project is still open, and not closed and opened again in the meantime. */
  const isAlive = (tree: Tree): boolean => trees.get(tree.view) === tree

  /** Drops what is known about a folder and everything below it, and the reports for them. */
  function unload(tree: Tree, folder: string): void {
    for (const map of [tree.listings, tree.requests]) {
      for (const path of map.keys()) {
        if (isAtOrBelowPath(path, folder)) map.delete(path)
      }
    }
    for (const path of tree.view.unreadable) {
      if (isAtOrBelowPath(path, folder)) tree.view.unreadable.delete(path)
    }
    void window.endurance.files.release(tree.project.id, folder).catch(console.error)
  }

  /** For a folder that is gone: a new one of the same name starts collapsed. */
  function forget(tree: Tree, folder: string): void {
    for (const path of tree.expanded) {
      if (isAtOrBelowPath(path, folder)) tree.expanded.delete(path)
    }
    unload(tree, folder)
  }

  /** Closes the name field if what it belongs to has disappeared. */
  function checkEdit(tree: Tree): void {
    const { edit } = tree.view
    // Not reading the rows without one: they are costly to rebuild with many folders open.
    if (!edit) return
    const { rows } = tree.view
    const path = edit.type === 'rename' ? edit.path : edit.folder
    if (path !== tree.project.root && !rows.some((row) => row.path === path)) cancel(tree)
  }

  /** Keeps what is open below a freshly listed folder in step with it. */
  function reconcile(tree: Tree, folder: string, entries: FileEntry[]): void {
    for (const path of [...tree.expanded]) {
      if (parentPath(path) !== folder) continue
      const entry = entries.find((each) => each.name === nameOf(path))
      if (entry?.kind !== 'folder') forget(tree, path)
      else if (!tree.listings.has(path)) void load(tree, path)
    }
  }

  /**
   * Lists a folder (again). Resolves when the tree shows the newest listing of it, also if a
   * later request has taken over from this one.
   */
  function load(tree: Tree, folder: string): Promise<void> {
    const request: Promise<void> = fetchInto(
      tree,
      folder,
      () => !isAlive(tree) || tree.requests.get(folder) !== request,
    )
    tree.requests.set(folder, request)
    return request
  }

  async function fetchInto(tree: Tree, folder: string, isOutdated: () => boolean): Promise<void> {
    const { project, view } = tree
    const isRoot = folder === project.root
    /** What an outdated request resolves with: nothing if the folder is not wanted any more. */
    const newer = (): Promise<void> | undefined =>
      isAlive(tree) ? tree.requests.get(folder) : undefined
    let entries: FileEntry[] | null
    try {
      entries = await window.endurance.files.list(project.id, folder)
    } catch (error) {
      if (isOutdated()) return newer()
      console.error(error)
      // What is expanded stays: the folder may be readable again later.
      tree.listings.delete(folder)
      if (isRoot) view.status = 'unreachable'
      else view.unreadable.add(folder)
      checkEdit(tree)
      return
    }
    if (isOutdated()) return newer()
    if (entries === null) {
      if (isRoot) {
        tree.listings.delete(folder)
        view.status = 'unreachable'
      } else {
        forget(tree, folder)
      }
    } else {
      view.unreadable.delete(folder)
      // Not replaced by the same entries: nothing redraws, which a report about all open
      // folders after a storm of file events relies on.
      if (!sameEntries(tree.listings.get(folder), entries)) {
        tree.listings.set(folder, markRaw(entries))
      }
      if (isRoot) view.status = 'ready'
      reconcile(tree, folder, entries)
    }
    checkEdit(tree)
  }

  /**
   * Lists several folders (again) and shows the answers together. With many folders open, the
   * tree takes long to redraw (about 2 ms a row), and one redraw for each answer froze the page
   * for 21 s with 500 folders open (IDE-87). So the rows stay as they are until all have answered.
   */
  async function loadAll(tree: Tree, folders: string[]): Promise<void> {
    tree.holds.value++
    try {
      await Promise.all(folders.map((folder) => load(tree, folder)))
    } finally {
      tree.holds.value--
    }
    // The checks of each answer saw the rows as they were before.
    checkEdit(tree)
  }

  /** Whether the folder of the last run can be opened again: it is below an open folder, and a folder. */
  function canRestore(tree: Tree, path: string): boolean {
    const parent = parentPath(path)
    if (parent !== tree.project.root && !tree.expanded.has(parent)) return false
    const entry = tree.listings.get(parent)?.find((each) => each.name === nameOf(path))
    // Not through a link: it can lead out of the project, or back into it (a loop).
    return entry?.kind === 'folder' && !entry.link
  }

  /**
   * Opens the folders of the last run, level by level and in batches, so that the page stays usable
   * and the shallow ones are there first. What is gone is left out without a word: it is not
   * listed by its parent. A newer "Alle aufklappen" or "Alle zuklappen" ends it.
   */
  async function restoreFolders(tree: Tree, saved: readonly string[]): Promise<void> {
    const run = ++tree.bulk
    // The project folder is on screen already; its listing is what the first level hangs on.
    await tree.requests.get(tree.project.root)
    for (const level of restoreLevels(saved, tree.project.root)) {
      for (const batch of inBatches(level, restoreBatch)) {
        if (!isAlive(tree) || tree.bulk !== run) return
        const wanted = batch.filter((path) => canRestore(tree, path))
        if (wanted.length === 0) continue
        for (const path of wanted) tree.expanded.add(path)
        await loadAll(tree, wanted)
      }
    }
  }

  /** Brings back what the project showed before: the left view and the unfolded folders (IDE-196). */
  async function restoreView(tree: Tree): Promise<void> {
    const { id } = tree.project
    const search = useSearchStore()
    try {
      const saved = await window.endurance.state.viewOf(id)
      if (!isAlive(tree)) return
      if (saved?.leftView === 'search') search.showView(id, 'search')
      if (saved) await restoreFolders(tree, saved.folders)
    } catch (cause) {
      // Nothing is brought back, and the tree is as good as new: it is the default.
      console.error(cause)
    }
    if (!isAlive(tree)) return
    // Built now, so that a report reading it later has something to depend on.
    search.stateOf(id)
    restored.add(id)
  }

  /**
   * What the project shows beside its tabs, for the report of the state; undefined until it
   * has been brought back, or without a tree.
   */
  function viewOf(projectId: string): ProjectView | undefined {
    if (!restored.has(projectId)) return undefined
    const tree = treeOf(projectId)
    if (!tree) return undefined
    const left = useSearchStore().stateOf(projectId)?.view
    return { folders: tree.saved.value, leftView: left === 'search' ? 'search' : 'files' }
  }

  const projects = useProjectsStore()
  /**
   * The folders that changed while nobody could see their tree: the project is behind another,
   * or the window is hidden. A build in a background project reports in bursts, and listing
   * and redrawing a tree that is not shown for each one costs time for nothing (IDE-181). They
   * are listed when the project comes to the front or the window is shown again.
   */
  const stale = new WeakMap<Tree, Set<string>>()

  const stopChanges = window.endurance.files.onChanged(({ projectId, folders }) => {
    const tree = treeOf(projectId)
    if (!tree) return
    const shown = folders.filter((folder) => isShown(tree, folder))
    if (projectId === projects.activeId && !isPageHidden()) return void loadAll(tree, shown)
    const kept = stale.get(tree) ?? new Set<string>()
    for (const folder of shown) kept.add(folder)
    stale.set(tree, kept)
  })

  function catchUp(): void {
    const tree = projects.activeId === null ? undefined : treeOf(projects.activeId)
    const kept = tree && stale.get(tree)
    if (!tree || !kept || isPageHidden()) return
    stale.delete(tree)
    void loadAll(
      tree,
      [...kept].filter((folder) => isShown(tree, folder)),
    )
  }
  watch(() => projects.activeId, catchUp)
  const stopFocus = refreshOnFocus(catchUp)
  onScopeDispose(() => {
    stopChanges()
    stopFocus()
  })

  async function expandIn(tree: Tree, folder: string): Promise<void> {
    if (folder === tree.project.root || tree.expanded.has(folder)) return
    tree.expanded.add(folder)
    await load(tree, folder)
  }

  async function expand(projectId: string, folder: string): Promise<void> {
    const tree = treeOf(projectId)
    if (tree?.view.rows.some((row) => row.path === folder && row.kind === 'folder')) {
      await expandIn(tree, folder)
    }
  }

  /** What was open inside the folder is open again when it is expanded again. */
  function collapse(projectId: string, folder: string): void {
    const tree = treeOf(projectId)
    if (!tree?.expanded.delete(folder)) return
    unload(tree, folder)
    checkEdit(tree)
  }

  /**
   * Opens every folder that `policy` allows, level by level, so the shallow ones come first when
   * `maxOpenFolders` ends it. The page stays usable: the folders are listed by asynchronous
   * calls, one redraw for each level (`loadAll`). A newer run, `collapseAll` or closing the
   * project ends it.
   */
  async function expandAll(projectId: string, policy: ExpandPolicy): Promise<void> {
    const tree = treeOf(projectId)
    if (!tree || tree.view.status !== 'ready' || tree.view.expanding) return
    const { view } = tree
    const run = ++tree.bulk
    view.notice = null
    view.origin = 'tree'
    view.expanding = true
    /** Each folder is tried once: one that vanishes while it is opened would come back as closed. */
    const tried = new Set<string>()
    try {
      for (;;) {
        const wanted = view.rows.filter((row) => !tried.has(row.path) && isExpandable(row, policy))
        if (wanted.length === 0) return
        const room = Math.max(maxOpenFolders - view.rows.filter((row) => row.expanded).length, 0)
        const batch = wanted.slice(0, room)
        for (const row of batch) {
          tried.add(row.path)
          tree.expanded.add(row.path)
        }
        await loadAll(
          tree,
          batch.map((row) => row.path),
        )
        if (!isAlive(tree) || tree.bulk !== run) return
        if (batch.length < wanted.length) {
          view.notice = t('files.notice.expandLimit', { limit: String(maxOpenFolders) })
          return
        }
      }
    } finally {
      if (isAlive(tree) && tree.bulk === run) view.expanding = false
    }
  }

  /**
   * Closes every folder, also what was open inside a closed one. The focus goes with `current`
   * to the topmost folder that is still in sight.
   */
  function collapseAll(projectId: string): void {
    const tree = treeOf(projectId)
    if (!tree) return
    tree.bulk++
    tree.view.expanding = false
    tree.view.notice = null
    const top = [...tree.expanded].filter((path) => parentPath(path) === tree.project.root)
    tree.expanded.clear()
    for (const folder of top) unload(tree, folder)
    checkEdit(tree)
  }

  function select(projectId: string, path: string): void {
    const view = states.of(projectId)
    if (view) view.selected = path
  }

  function open(projectId: string, path: string): void {
    useEditorStore().openFile(projectId, path)
  }

  function cancel(tree: Tree): void {
    tree.view.edit = null
    tree.view.editError = null
  }

  function cancelEdit(projectId: string): void {
    const tree = treeOf(projectId)
    if (tree) cancel(tree)
  }

  function startEdit(tree: Tree, edit: TreeEdit): void {
    tree.view.edit = edit
    tree.view.editError = null
    tree.view.error = null
  }

  /** Opens the name field for a new entry in `folder`, which it expands. */
  function startCreate(projectId: string, folder: string, kind: NewEntryKind): void {
    const tree = treeOf(projectId)
    if (!tree || tree.view.status !== 'ready') return
    startEdit(tree, { type: 'create', folder, kind })
    void expandIn(tree, folder)
  }

  function startRename(projectId: string, path: string): void {
    const tree = treeOf(projectId)
    if (!tree?.view.rows.some((row) => row.path === path)) return
    tree.view.selected = path
    startEdit(tree, { type: 'rename', path })
  }

  /** Moves what is expanded along with a renamed folder. */
  function moveExpanded(tree: Tree, from: string, to: string): void {
    const moved = [...tree.expanded].filter((path) => isAtOrBelowPath(path, from))
    if (moved.length === 0) return
    forget(tree, from)
    for (const path of moved) tree.expanded.add(to + path.slice(from.length))
  }

  async function submitEdit(projectId: string, name: string): Promise<void> {
    const tree = treeOf(projectId)
    const edit = tree?.view.edit
    if (!tree || !edit || tree.submitting) return
    if (name === '' || (edit.type === 'rename' && name === nameOf(edit.path))) {
      cancel(tree)
      return
    }

    const files = window.endurance.files
    const folder = edit.type === 'create' ? edit.folder : parentPath(edit.path)
    const path = childPath(folder, name)
    tree.submitting = true
    let result: FileResult | TabInTheWay
    try {
      result =
        edit.type === 'create'
          ? await files.create(projectId, edit.folder, name, edit.kind)
          : // Through the editor, so that its open tabs move along.
            await useEditorStore().followRename(projectId, edit.path, path, () =>
              files.rename(projectId, edit.path, name),
            )
    } catch (error) {
      console.error(error)
      result = { ok: false, reason: 'failed' }
    } finally {
      tree.submitting = false
    }
    if (!isAlive(tree)) return

    if (!result.ok) {
      // The field may have been closed, or opened for something else, in the meantime.
      const message =
        result.reason === 'tab-in-the-way'
          ? inTheWayMessage(result)
          : messageFor(edit.type, result.reason, name)
      if (tree.view.edit === edit) tree.view.editError = message
      else tree.view.error = message
      return
    }
    if (edit.type === 'rename') moveExpanded(tree, edit.path, path)
    tree.view.selected = path
    // The field goes only once the new row is there, so the focus can move straight to it.
    await load(tree, folder)
    if (tree.view.edit === edit) cancel(tree)
    if (edit.type === 'create' && edit.kind === 'file') open(projectId, path)
  }

  /** The row that takes the focus when `path` goes: the next one, else the one before. */
  function neighborOf(rows: TreeRow[], path: string): string | null {
    const index = rows.findIndex((row) => row.path === path)
    const next = rows.slice(index + 1).find((row) => !isAtOrBelowPath(row.path, path))
    return (next ?? rows[index - 1])?.path ?? null
  }

  /** What the last operation said is gone, and the next one says its own where it was started. */
  function begin(tree: Tree, origin: ErrorOrigin): void {
    tree.view.error = null
    tree.view.notice = null
    tree.view.origin = origin
  }

  /**
   * Lets another store say something about a path in the place where the user asked for it: a
   * failure, or with `harmless` a note that is not red (IDE-195).
   */
  function say(projectId: string, text: string, origin: ErrorOrigin, harmless = false): void {
    const tree = treeOf(projectId)
    if (!tree) return
    begin(tree, origin)
    if (harmless) tree.view.notice = text
    else tree.view.error = text
  }

  /** Shows the entry, or the project folder, in the Finder. */
  async function showInFinder(
    projectId: string,
    path: string,
    origin: ErrorOrigin = 'tree',
  ): Promise<void> {
    const tree = treeOf(projectId)
    if (!tree) return
    begin(tree, origin)
    let result: FileResult
    try {
      result = await window.endurance.files.reveal(projectId, path)
    } catch (error) {
      console.error(error)
      result = { ok: false, reason: 'failed' }
    }
    if (!result.ok && isAlive(tree)) {
      tree.view.error = messageFor('reveal', result.reason, nameOf(path))
    }
  }

  /** Puts the path on the clipboard. `copiedPaths` counts the successes, for the announcement. */
  async function copyPath(
    projectId: string,
    path: string,
    kind: PathKind,
    origin: ErrorOrigin = 'tree',
  ): Promise<void> {
    const tree = treeOf(projectId)
    if (!tree) return
    begin(tree, origin)
    let result: FileResult
    try {
      result = await window.endurance.files.copyPath(projectId, path, kind)
    } catch (error) {
      console.error(error)
      result = { ok: false, reason: 'failed' }
    }
    if (result.ok) {
      copiedPaths.value += 1
      // A short note where it was asked for; it goes by itself (`FilesNotice.vue`).
      if (isAlive(tree)) tree.view.notice = t('files.pathCopied')
    } else if (isAlive(tree)) {
      tree.view.error = t('files.error.copyPathFailed', { name: nameOf(path) })
    }
  }

  /** Opens an HTML file in the default browser. */
  async function openInBrowser(
    projectId: string,
    path: string,
    origin: ErrorOrigin = 'tree',
  ): Promise<void> {
    const tree = treeOf(projectId)
    if (!tree) return
    begin(tree, origin)
    let result: FileResult
    try {
      result = await window.endurance.files.openInBrowser(projectId, path)
    } catch (error) {
      console.error(error)
      result = { ok: false, reason: 'failed' }
    }
    if (!result.ok && isAlive(tree)) {
      tree.view.error = messageFor('open', result.reason, nameOf(path))
    }
  }

  async function trash(projectId: string, path: string): Promise<void> {
    const tree = treeOf(projectId)
    if (!tree) return
    begin(tree, 'tree')
    // The question names the open files with typed text below the entry (IDE-189).
    const editor = useEditorStore()
    const inFolder = parentPath(path).length + 1
    const unsaved = (await editor.unsavedFiles(projectId))
      .filter((file) => isAtOrBelowPath(file, path))
      .map((file) => file.slice(inFolder))
    if (!isAlive(tree)) return
    // Decided now: the report of the change can arrive before the answer.
    const { current, rows } = tree.view
    const losesFocus = current !== null && isAtOrBelowPath(current, path)
    const neighbor = neighborOf(rows, path)
    let result: TrashResult
    try {
      result = await window.endurance.files.trash(projectId, path, unsaved)
    } catch (error) {
      console.error(error)
      result = { ok: false, reason: 'failed' }
    }
    if (!isAlive(tree)) return
    if (!result.ok) {
      if (result.reason === 'cancelled') return
      tree.view.error = messageFor('trash', result.reason, nameOf(path))
      if (result.reason === 'missing') await load(tree, parentPath(path))
      return
    }
    if (losesFocus) tree.view.selected = neighbor
    // Tabs without typed text go with the file; the others keep their text.
    await editor.trashed(projectId, path)
    forget(tree, path)
    await load(tree, parentPath(path))
  }

  /**
   * Expands the folders above `file` (others stay as they are) and selects it. Ignored for a
   * path outside the project folder.
   */
  async function reveal(projectId: string, file: string): Promise<void> {
    const tree = treeOf(projectId)
    const { root } = tree?.project ?? {}
    if (!tree || tree.view.status !== 'ready' || !root) return
    // Spelled like the root, or the way up would not end there on Windows.
    const path = inRootSpelling(root, file)
    if (path === root || !isAtOrBelowPath(path, root)) return
    const folders: string[] = []
    for (let folder = parentPath(path); folder !== root; folder = parentPath(folder)) {
      folders.unshift(folder)
    }
    // From the top: a folder is listed once the one above it is.
    for (const folder of folders) await expandIn(tree, folder)
    // A folder that was open before is listed by its parent's listing, not by `expandIn`.
    await tree.requests.get(parentPath(path))
    if (isAlive(tree)) tree.view.selected = path
  }

  /** To read from outside the store; changes go through the actions. */
  const stateOf: (projectId: string) => Readonly<FilesState> | undefined = states.of

  return {
    stateOf,
    viewOf,
    reveal,
    expand,
    collapse,
    expandAll,
    collapseAll,
    select,
    open,
    startCreate,
    startRename,
    cancelEdit,
    submitEdit,
    trash,
    showInFinder,
    say,
    /** The × of the notice: what the last operation said is forgotten. */
    dismissMessage(projectId: string): void {
      const view = states.of(projectId)
      if (view) {
        view.error = null
        view.notice = null
      }
    },
    copiedPaths,
    copyPath,
    openInBrowser,
  }
})
