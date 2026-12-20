import {
  EditorSelection,
  type EditorState as DocumentState,
  type StateEffect,
  type Text,
  type TransactionSpec,
} from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, ref, shallowReactive, shallowRef, watch } from 'vue'
import type {
  DiskFile,
  FileText,
  ImageFile,
  RefusalReason,
  SaveFailure,
  SaveResult,
  TextFormat,
  WatchedFile,
} from '../../../shared/editor'
import { isAtOrBelowPath } from '../../../shared/files'
import { isPicture } from '../../../shared/images'
import { baseName as nameOf } from '../../../shared/paths'
import type {
  CursorPosition,
  ProjectSession,
  ScrollPosition,
  SessionFile,
} from '../../../shared/state'
import { closeFocusedTab } from '../close-tab'
import { t } from '../i18n'
import {
  createEditorState,
  documentOf,
  forgetHistory,
  maxReloadSteps,
  renameDocument,
  replaceDocument,
  syntaxUpdate,
} from '../editor/document'
import { isSyntaxLoaded, loadSyntax } from '../editor/languages'
import { isModalOpen } from '../modal'
import { createProjectStates } from './project-state'
import { isPageHidden } from '../while-visible'
import { useProjectsStore } from './projects'
import { neighbourAfterClose } from './tab-set'

export interface EditorState {
  /** The files with a tab, in tab order. Absolute paths below the project's root. */
  openPaths: string[]
  activePath: string | null
}

/**
 * What happened to a file outside of the editor that the user has to decide on. While there is
 * such an issue, saving does nothing.
 */
export type DiskIssue =
  /** Changed, while the editor held changes of its own. */
  | { kind: 'changed'; version: string }
  /** Deleted or renamed. */
  | { kind: 'deleted' }
  /** Changed into something that cannot be shown; `version` is null if it cannot be replaced. */
  | { kind: 'unreadable'; reason: RefusalReason; version: string | null }

/** A picture file (PNG, JPEG, …) that is shown as an image tab; see `FileBuffer.image`. */
export interface PictureData {
  version: string
  /** Size of the file in bytes. */
  bytes: number
  /** A `data:` URL. */
  url: string
}

/**
 * An open file. Its text is in a CodeMirror state, see `stateOfBuffer`. The status `image` is a
 * picture file: it has no text, and `image` holds what is shown.
 */
export interface FileBuffer {
  readonly projectId: string
  /** Changes when the file is renamed in the tree, and only through the store. */
  path: string
  status: 'loading' | 'ready' | 'refused' | 'image'
  /** Why the file cannot be shown, with the status `refused`. */
  refusal: RefusalReason | 'missing' | null
  image: PictureData | null
  /**
   * Whether the text of a ready file is shown rendered (`renderedViewOf` in editor/rendered-view.ts
   * says how) and not as text. The choice of the user, kept for the tab.
   */
  rendered: boolean
  /** Counts the changes to the text, however they came about. For views that render it. */
  revision: number
  /** The text differs from what was last read from or written to the disk. */
  dirty: boolean
  disk: DiskIssue | null
  /** The file was moved to the Trash from the file tree while the buffer held typed text. */
  trashed: boolean
  saveFailure: SaveFailure | null
  /** Of the cursor, both counted from 1. */
  line: number
  column: number
  /** What is at the top of the view; null until a view has scrolled it. */
  scroll: ScrollPosition | null
}

/** What belongs to a buffer but must not be made reactive. */
interface Content {
  state: DocumentState
  /** The text as the disk has it, as far as known. */
  saved: Text
  /** The version of the file that `saved` stands for. */
  version: string
  format: TextFormat
  /** The view that shows the buffer right now. It then holds the current state. */
  view: EditorView | null
  /** Scroll position while no view shows the buffer. */
  scroll: StateEffect<unknown> | null
  /** From the last run, until a view shows the buffer and goes there. */
  top: ScrollPosition | null
  /** How many reloads from outside the history holds since it was last emptied (IDE-185). */
  reloads: number
}

export interface UnsavedPrompt {
  title: string
  message: string
  /** Names of the files that would lose changes. */
  files: string[]
  /** False if there is something to decide first, so that saving all is not possible. */
  canSave: boolean
  /**
   * A question that is not about unsaved text (the rename of a symbol, IDE-192): the dialog has
   * "Abbrechen" and this button, which answers `'save'`, and no "Verwerfen".
   */
  proceed?: string
}

export type PromptChoice = 'save' | 'discard' | 'cancel'

/** A place in a file, in the editor's positions, counted from 1. */
export interface TextPosition {
  line: number
  column: number
  /** Of what to select from there. */
  length: number
}

/** A rename that would need the tab of another file, which holds text found nowhere else. */
export interface TabInTheWay {
  ok: false
  reason: 'tab-in-the-way'
  path: string
}

type TextFile = Extract<DiskFile, { kind: 'text' }>

/** Where the user was in a file. */
type FileView = Pick<SessionFile, 'cursor' | 'scroll' | 'rendered'>

/** A rename that is under way: nothing reads or writes the files at or below `paths`. */
interface Hold {
  projectId: string
  paths: string[]
  released: Promise<void>
}

const isHeld = ({ projectId, paths }: Hold, file: WatchedFile): boolean =>
  file.projectId === projectId && paths.some((path) => isAtOrBelowPath(file.path, path))

/** The line, as far as the text still has it. */
const lineIn = (doc: Text, line: number): number => Math.max(Math.min(line, doc.lines), 1)

const within = (doc: Text, { line, offset }: ScrollPosition): ScrollPosition => ({
  line: lineIn(doc, line),
  offset,
})

/** The state with the cursor at the place of the last run, as near as the text allows. */
function withCursor(state: DocumentState, cursor: CursorPosition | null): DocumentState {
  if (!cursor) return state
  const line = state.doc.line(lineIn(state.doc, cursor.line))
  // state.json is the user's to edit: a column below 1 is no place in the line.
  const anchor = Math.min(line.from + Math.max(cursor.column - 1, 0), line.to)
  return state.update({ selection: { anchor } }).state
}

const centerCursor = (state: DocumentState): StateEffect<unknown> =>
  EditorView.scrollIntoView(state.selection.main.head, { y: 'center' })

const keyOf = ({ projectId, path }: WatchedFile): string => `${projectId}\0${path}`
const formatOf = ({ eol, bom }: TextFormat): TextFormat => ({ eol, bom })

/**
 * Whether closing the buffer could lose text that was typed and is nowhere else. A buffer
 * without typed changes never counts, whatever happened to its file: it shows what the file
 * held (IDE-189).
 */
export const isUnsaved = (buffer: FileBuffer): boolean =>
  buffer.status === 'ready' && buffer.dirty

/**
 * The pictures of tabs that are not in front keep their data (a `data:` URL, a third larger
 * than the file) only up to this many bytes of file, the ones shown last first (IDE-185). Ten
 * large pictures held 270 MB. A picture that let go is read again when its tab is shown.
 */
export const pictureBudgetBytes = 64 * 1024 * 1024

export const useEditorStore = defineStore('editor', () => {
  const projects = useProjectsStore()
  /** The buffers that hold picture data, the one shown last at the end. */
  const pictures: FileBuffer[] = []

  const contents = new WeakMap<FileBuffer, Content>()
  /** Reading and writing of one file happen one after the other, in this chain. */
  const chains = new WeakMap<FileBuffer, Promise<unknown>>()
  /** The buffers of all projects, which is also the list of files to watch. */
  const live = new Map<string, FileBuffer>()
  const holds = new Set<Hold>()

  /** Sends the list of files to watch to the main process. */
  function syncWatches(): void {
    const files = [...live.values()].map(({ projectId, path }) => ({ projectId, path }))
    window.endurance.editor.watch(files).catch((cause: unknown) => console.error(cause))
  }

  const states = createProjectStates(() => {
    const state = {
      tabs: reactive<EditorState>({ openPaths: [], activePath: null }),
      /** The file that was in front before another kind of tab covered the files. */
      covered: ref<string | null>(null),
      /** See `focusRequestsOf`. */
      focusRequests: ref(0),
      /** Counts the places asked for, so that only the last one is gone to. */
      places: 0,
      buffers: shallowReactive(new Map<string, FileBuffer>()),
      /** From the last run, for tabs whose file has not been read yet. By path. */
      kept: reactive(new Map<string, FileView>()),
    }
    onScopeDispose(() => {
      const held = [...state.buffers.values()]
      for (const buffer of held) {
        live.delete(keyOf(buffer))
        forgetPicture(buffer)
      }
      if (held.length > 0) syncWatches()
    })
    return state
  })

  /** To read; tabs open and close through `openFile`, `closeFile` and the like. */
  const stateOf = (projectId: string): Readonly<EditorState> | undefined =>
    states.of(projectId)?.tabs
  const bufferOf = (projectId: string, path: string): FileBuffer | undefined =>
    states.of(projectId)?.buffers.get(path)

  /** False once the tab or the project is closed, also if it was opened again meanwhile. */
  const isLive = (buffer: FileBuffer): boolean =>
    bufferOf(buffer.projectId, buffer.path) === buffer

  function enqueue<Result>(buffer: FileBuffer, task: () => Promise<Result>): Promise<Result> {
    const result = (chains.get(buffer) ?? Promise.resolve()).then(task)
    chains.set(
      buffer,
      result.catch((cause: unknown) => console.error(cause)),
    )
    return result
  }

  const settled = async (buffer: FileBuffer): Promise<void> => {
    await chains.get(buffer)
  }

  // --- The text of a buffer -------------------------------------------------------------

  /** Updates what the UI shows about a buffer after its text or cursor changed. */
  function describe(buffer: FileBuffer, content: Content, textChanged = true): void {
    const { state } = content
    // A step of the cursor leaves the text, and with it whether it is saved, as it was.
    if (textChanged) buffer.dirty = !state.doc.eq(content.saved)
    const head = state.selection.main.head
    const line = state.doc.lineAt(head)
    buffer.line = line.number
    buffer.column = head - line.from + 1
  }

  /** The view reports every new state of the buffer that it shows. */
  function sync(buffer: FileBuffer, state: DocumentState): void {
    const content = contents.get(buffer)
    if (!content) return
    // The same text object: nothing to compare. Only a change makes a new one.
    const textChanged = content.state.doc !== state.doc
    if (textChanged && !content.state.doc.eq(state.doc)) buffer.revision += 1
    content.state = state
    describe(buffer, content, textChanged)
    // Back to the text that was saved, while the file was changed outside: nothing is left to
    // choose between, and the buffer shows the file as it is now (IDE-149).
    if (!buffer.dirty && buffer.disk?.kind === 'changed') void enqueue(buffer, () => refresh(buffer))
  }

  const stateOfBuffer = (buffer: FileBuffer): DocumentState | undefined =>
    contents.get(buffer)?.state

  /** The text of a buffer as it would be written now, unsaved changes included (IDE-84). */
  function fileTextOf(buffer: FileBuffer): FileText | undefined {
    const content = contents.get(buffer)
    return content && { text: content.state.doc.toString(), ...formatOf(content.format) }
  }

  /**
   * A view takes over a buffer: it gets its state and where it was scrolled to, or, the first
   * time after a restart, what was at the top then.
   */
  function attach(
    buffer: FileBuffer,
    view: EditorView,
  ):
    | { state: DocumentState; scroll: StateEffect<unknown> | null; top: ScrollPosition | null }
    | undefined {
    const content = contents.get(buffer)
    if (!content) return undefined
    content.view = view
    const { state, scroll } = content
    // The file may have become shorter since, while nothing showed it.
    const top = content.top && within(state.doc, content.top)
    content.top = null
    return { state, scroll, top }
  }

  function detach(buffer: FileBuffer, view: EditorView, scroll: StateEffect<unknown>): void {
    const content = contents.get(buffer)
    if (!content || content.view !== view) return
    content.view = null
    content.scroll = scroll
  }

  /** Changes the text of a buffer, whether a view shows it or not, without scrolling. */
  function apply(buffer: FileBuffer, content: Content, spec: TransactionSpec): void {
    const { view } = content
    if (view) {
      // The view itself keeps what is in sight where it is.
      view.dispatch(spec)
      sync(buffer, view.state)
    } else {
      const transaction = content.state.update(spec)
      content.scroll = content.scroll?.map(transaction.changes) ?? null
      sync(buffer, transaction.state)
    }
  }

  /**
   * Puts the syntax of the language of the file into its state once the pack is loaded. A state
   * is made at once with the packs that are there (IDE-186); a language that was not used yet
   * follows a moment later, and the view shows it as soon as it is in.
   */
  function showSyntax(buffer: FileBuffer): void {
    const { path } = buffer
    if (isSyntaxLoaded(path)) return
    loadSyntax(path).then(
      (extension) => {
        const content = contents.get(buffer)
        // Closed, or renamed meanwhile: a rename asks for the new language by itself.
        if (!content || !isLive(buffer) || buffer.path !== path) return
        apply(buffer, content, syntaxUpdate(extension))
      },
      (cause: unknown) => console.error(cause),
    )
  }

  /** Takes over what the disk holds. Undo brings the previous text back. */
  function load(buffer: FileBuffer, content: Content, file: TextFile): void {
    content.saved = documentOf(file)
    content.version = file.version
    content.format = formatOf(file)
    buffer.disk = null
    buffer.trashed = false
    buffer.saveFailure = null
    const reload = replaceDocument(content.state, file)
    if (reload.changes.length === 0) {
      apply(buffer, content, reload)
      // What was saved has changed, though the text has not.
      describe(buffer, content)
      return
    }
    // The steps of earlier reloads hold the text they replaced: only so many stay.
    if (content.reloads >= maxReloadSteps) {
      for (const empty of forgetHistory()) apply(buffer, content, empty)
      content.reloads = 0
    }
    apply(buffer, content, reload)
    content.reloads++
    describe(buffer, content)
    // The very text object that is shown: later comparisons with it end at once.
    if (!buffer.dirty) content.saved = content.state.doc
  }

  /**
   * For what changes the text of several files at once (a rename across files): waits until
   * what is under way for the buffer ends, and says what the buffer holds if it can be edited.
   * `shown`: a view has the buffer, so the language server knows its text as it is typed. A
   * buffer that is not shown is known to the server only as the file on disk.
   */
  async function editableText(
    buffer: FileBuffer,
  ): Promise<{ doc: Text; shown: boolean } | undefined> {
    await settled(buffer)
    const content = contents.get(buffer)
    if (!content || buffer.status !== 'ready' || !isLive(buffer)) return undefined
    return { doc: content.state.doc, shown: content.view !== null }
  }

  /**
   * Changes the text of a ready buffer like the user's typing would: the history has it, and the
   * buffer is unsaved afterwards. False if there is nothing to change.
   */
  function editText(buffer: FileBuffer, spec: TransactionSpec): boolean {
    const content = contents.get(buffer)
    if (!content || buffer.status !== 'ready' || !isLive(buffer)) return false
    apply(buffer, content, spec)
    return true
  }

  // --- The disk -------------------------------------------------------------------------

  /** Brings a loaded buffer together with what its file is now. */
  function reconcile(buffer: FileBuffer, content: Content, file: DiskFile): void {
    if (file.kind === 'missing') {
      buffer.disk = { kind: 'deleted' }
      return
    }
    // Back from the Trash, or never gone.
    buffer.trashed = false
    // As it was last read or written; this is also how a save of our own comes back.
    if (file.version === content.version) {
      buffer.disk = null
    } else if (file.kind === 'refused') {
      buffer.disk = { kind: 'unreadable', reason: file.reason, version: file.version }
    } else if (documentOf(file).eq(content.state.doc)) {
      // The file holds what the editor shows: nothing to decide.
      load(buffer, content, file)
    } else if (!buffer.dirty) {
      load(buffer, content, file)
    } else {
      buffer.disk = { kind: 'changed', version: file.version }
    }
    if (!buffer.dirty && buffer.disk === null) buffer.saveFailure = null
  }

  /**
   * What the main process says about the file. Null if the reading itself failed (the answer
   * got lost): that says nothing about the file, so nothing may be decided from it.
   */
  async function readFile({ projectId, path }: FileBuffer): Promise<DiskFile | null> {
    try {
      return await window.endurance.editor.read(projectId, path)
    } catch (cause) {
      console.error(cause)
      return null
    }
  }

  /** How long to wait before the next try when reading failed on the way. */
  const retryDelays = [300, 1000, 3000]
  const failedReads = new WeakMap<FileBuffer, number>()

  /** Reads the file again after a failed reading. False once it has tried often enough. */
  function retryRead(buffer: FileBuffer): boolean {
    const failures = failedReads.get(buffer) ?? 0
    const delay = retryDelays[failures]
    if (delay === undefined) {
      // The next change of the file starts a new round of tries.
      failedReads.delete(buffer)
      return false
    }
    failedReads.set(buffer, failures + 1)
    setTimeout(() => {
      if (isLive(buffer)) void enqueue(buffer, () => refresh(buffer))
    }, delay)
    return true
  }

  function forgetPicture(buffer: FileBuffer): void {
    const known = pictures.indexOf(buffer)
    if (known >= 0) pictures.splice(known, 1)
  }

  const isInFront = (buffer: FileBuffer): boolean =>
    states.of(buffer.projectId)?.tabs.activePath === buffer.path

  /** Notes that the picture of the buffer is wanted now, and lets go of what is over budget. */
  function touchPicture(buffer: FileBuffer): void {
    const known = pictures.indexOf(buffer)
    if (known >= 0) pictures.splice(known, 1)
    pictures.push(buffer)
    let held = 0
    // From the one shown last to the one shown longest ago: what fits stays, and what is in
    // front always does.
    for (let index = pictures.length - 1; index >= 0; index--) {
      const each = pictures[index]
      if (!each) continue
      held += each.image?.bytes ?? 0
      if (held > pictureBudgetBytes && !isInFront(each) && each !== buffer) {
        held -= each.image?.bytes ?? 0
        each.image = null
        pictures.splice(index, 1)
      }
    }
  }

  /** Reads a picture file again (the bytes only come over if it is not too large). */
  async function refreshPicture(buffer: FileBuffer): Promise<void> {
    // Its data was let go and nobody looks at it: it is read when its tab is shown.
    if (buffer.status === 'image' && buffer.image === null && !isInFront(buffer)) return
    let file: ImageFile
    try {
      file = await window.endurance.editor.readImage(buffer.projectId, buffer.path)
    } catch (cause) {
      console.error(cause)
      file = { kind: 'refused', reason: 'no-access' }
    }
    if (!isLive(buffer)) return
    if (file.kind === 'image') {
      // The same bytes again: keep what the view shows, so that it keeps its zoom.
      if (buffer.image?.version !== file.version) {
        buffer.image = { version: file.version, bytes: file.bytes, url: file.url }
      }
      buffer.refusal = null
      buffer.status = 'image'
      touchPicture(buffer)
      return
    }
    buffer.image = null
    forgetPicture(buffer)
    buffer.refusal =
      file.kind === 'missing' ? 'missing' : file.reason === 'not-an-image' ? 'binary' : file.reason
    buffer.status = 'refused'
  }

  /** Reads the file again. Only to be called from within the chain of the buffer. */
  async function refresh(buffer: FileBuffer): Promise<void> {
    if (!isLive(buffer)) return
    // A picture has no text to keep: as long as nothing was read as text, it is shown as one.
    if (isPicture(buffer.path) && !contents.has(buffer)) return refreshPicture(buffer)
    const read = await readFile(buffer)
    if (!isLive(buffer)) return
    const content = contents.get(buffer)
    if (read === null) {
      // The reading failed on the way: what the buffer holds stays as it is, and a retry looks
      // again. Only a file that was never read says "no access" once the tries are used up.
      if (retryRead(buffer) || content) return
    }
    failedReads.delete(buffer)
    const file: DiskFile = read ?? { kind: 'refused', reason: 'no-access', version: null }

    if (content) {
      reconcile(buffer, content, file)
    } else if (file.kind === 'text') {
      const kept = states.of(buffer.projectId)?.kept
      const place = kept?.get(buffer.path)
      const state = withCursor(createEditorState(buffer.path, file), place?.cursor ?? null)
      const top = place?.scroll ? within(state.doc, place.scroll) : null
      const loaded: Content = {
        state,
        saved: state.doc,
        version: file.version,
        format: formatOf(file),
        view: null,
        reloads: 0,
        // Without a scroll position of its own, the view goes to where the cursor is.
        scroll: place?.cursor && !top ? centerCursor(state) : null,
        top,
      }
      contents.set(buffer, loaded)
      describe(buffer, loaded)
      showSyntax(buffer)
      buffer.scroll = top
      buffer.rendered = place?.rendered === true
      buffer.refusal = null
      buffer.image = null
      buffer.status = 'ready'
      kept?.delete(buffer.path)
    } else {
      buffer.refusal = file.kind === 'missing' ? 'missing' : file.reason
      buffer.image = null
      buffer.status = 'refused'
    }
  }

  /**
   * Writes the text over the `expected` version of the file. Only to be called from within the
   * chain of the buffer. Resolves to whether nothing is left to save.
   */
  async function write(
    buffer: FileBuffer,
    content: Content,
    expected: string | null,
  ): Promise<boolean> {
    // What is typed while the write runs is not part of it, and stays unsaved.
    const sent = content.state.doc
    const format = formatOf(content.format)
    let result: SaveResult
    try {
      result = await window.endurance.editor.write(
        buffer.projectId,
        buffer.path,
        { text: sent.toString(), ...format },
        expected,
      )
    } catch (cause) {
      console.error(cause)
      result = { kind: 'failed', reason: 'unknown' }
    }
    if (result.kind === 'saved') {
      content.saved = sent
      content.version = result.version
      buffer.disk = null
      buffer.trashed = false
      buffer.saveFailure = null
      describe(buffer, content)
      return !buffer.dirty
    }
    if (result.kind === 'failed') {
      buffer.saveFailure = result.reason
    } else {
      buffer.saveFailure = null
      // The file is not what we thought. Find out what it is, and let the user decide.
      await refresh(buffer)
    }
    return false
  }

  /**
   * Saves a buffer. Never replaces changes that were made outside: then the buffer gets a disk
   * issue instead. Resolves to whether nothing is left to save.
   */
  function save(projectId: string, path: string): Promise<boolean> {
    const buffer = bufferOf(projectId, path)
    if (!buffer) return Promise.resolve(true)
    return enqueue(buffer, async () => {
      const content = contents.get(buffer)
      if (!content || !isLive(buffer)) return true
      if (buffer.disk !== null) return false
      if (!buffer.dirty) return true
      return write(buffer, content, content.version)
    })
  }

  /** The user's decision against what happened outside: the text in the editor is written. */
  function keepMine(projectId: string, path: string): Promise<void> {
    const buffer = bufferOf(projectId, path)
    if (!buffer) return Promise.resolve()
    return enqueue(buffer, async () => {
      const content = contents.get(buffer)
      const issue = buffer.disk
      if (!content || !issue || !isLive(buffer)) return
      if (issue.kind === 'unreadable' && issue.version === null) return
      await write(buffer, content, issue.kind === 'deleted' ? null : issue.version)
    })
  }

  /** The user's decision for what happened outside: the editor shows the file as it is now. */
  function takeDisk(projectId: string, path: string): Promise<void> {
    const buffer = bufferOf(projectId, path)
    if (!buffer) return Promise.resolve()
    return enqueue(buffer, async () => {
      if (!isLive(buffer)) return
      const file = await readFile(buffer)
      const content = contents.get(buffer)
      // A reading that failed on the way changes nothing: the user can choose again.
      if (!file || !content || !isLive(buffer)) return
      if (file.kind === 'text') load(buffer, content, file)
      else reconcile(buffer, content, file)
    })
  }

  // --- Tabs -----------------------------------------------------------------------------

  /**
   * How the file tree and others ask the editor for a file: it gets a tab, or its tab becomes
   * the active one. Which project is in front does not change. Ignored if the project is not
   * open. `path` is absolute and built from the project's root, so that one file has one tab.
   */
  function openFile(projectId: string, path: string): void {
    const state = states.of(projectId)?.tabs
    if (!state) return
    if (!state.openPaths.includes(path)) state.openPaths.push(path)
    state.activePath = path
  }

  // --- Tabs of another kind -------------------------------------------------------------

  /** Close the tab that is in front of the files, for ⌘W. */
  const closeCovering = new Set<(projectId: string) => void>()

  /**
   * For a tab of another kind in the editor area, such as a comparison (stores/git-diff.ts):
   * while it is in front, no file is, so `activePath` is null. `openFile` brings a file back.
   * `close` is what ⌘W then calls, along with the ones of every other kind; each closes a tab
   * only if it has one in front. Returns the way to stop.
   */
  function onCloseCovering(close: (projectId: string) => void): () => void {
    closeCovering.add(close)
    return () => {
      closeCovering.delete(close)
    }
  }

  function coverFiles(projectId: string): void {
    const state = states.of(projectId)
    if (!state || state.tabs.activePath === null) return
    state.covered.value = state.tabs.activePath
    state.tabs.activePath = null
  }

  /** Puts the file of before in front again, if there is one. */
  function uncoverFiles(projectId: string): void {
    const state = states.of(projectId)
    if (!state) return
    state.tabs.activePath ??= state.covered.value ?? state.tabs.openPaths.at(-1) ?? null
  }

  /** Selects the place in the buffer, as near as the text allows, and scrolls it into view. */
  function reveal(buffer: FileBuffer, { line, column, length }: TextPosition): void {
    const content = contents.get(buffer)
    if (!content) return
    const { doc } = content.state
    const target = doc.line(Math.min(Math.max(line, 1), doc.lines))
    const from = Math.min(target.from + Math.max(column - 1, 0), target.to)
    // The cursor goes to the start: that is the column the status bar shows.
    const range = EditorSelection.range(Math.min(from + length, target.to), from)
    const scroll = EditorView.scrollIntoView(range, { y: 'center' })
    apply(buffer, content, { selection: EditorSelection.create([range]), effects: scroll })
    // Without a view, the next one that shows the buffer scrolls there.
    if (!content.view) {
      content.scroll = scroll
      content.top = null
    }
  }

  /**
   * For quick open and the search: like `openFile`, and puts the cursor into the editor, at
   * `position` if one is given.
   */
  function showFile(projectId: string, path: string, position?: TextPosition): void {
    openFile(projectId, path)
    const state = states.of(projectId)
    if (!state) return
    state.focusRequests.value++
    const place = ++state.places
    if (!position) return
    const existing = bufferOf(projectId, path)
    const buffer = existing ?? ensureBuffer(projectId, path)
    if (!buffer) return
    void enqueue(buffer, async () => {
      // The place was found in the file as it is on disk now. A new buffer has just read it.
      if (existing) await refresh(buffer)
      if (isLive(buffer) && state.places === place) reveal(buffer, position)
    })
  }

  /** Counts up whenever the cursor should go into the editor of the project. */
  const focusRequestsOf = (projectId: string): number =>
    states.of(projectId)?.focusRequests.value ?? 0

  /** The buffer of an open tab, reading the file the first time it is asked for. */
  function ensureBuffer(projectId: string, path: string): FileBuffer | undefined {
    const state = states.of(projectId)
    if (!state || !state.tabs.openPaths.includes(path)) return undefined
    const existing = state.buffers.get(path)
    if (existing) {
      // The tab of a picture whose data was let go is shown: read it again.
      if (existing.status === 'image' && existing.image === null) {
        void enqueue(existing, () => refresh(existing))
      }
      return existing
    }
    const buffer = shallowReactive<FileBuffer>({
      projectId,
      path,
      status: 'loading',
      refusal: null,
      image: null,
      rendered: false,
      revision: 0,
      dirty: false,
      disk: null,
      trashed: false,
      saveFailure: null,
      line: 1,
      column: 1,
      scroll: null,
    })
    state.buffers.set(path, buffer)
    live.set(keyOf(buffer), buffer)
    const hold = [...holds].find((each) => isHeld(each, buffer))
    if (hold) chains.set(buffer, hold.released)
    // Watched before it is read, so that no change between the two goes unnoticed.
    syncWatches()
    enqueue(buffer, () => refresh(buffer)).catch(() => {
      // Whatever went wrong while building the buffer, it must not stay "loading" for good.
      if (buffer.status !== 'loading') return
      buffer.refusal = 'no-access'
      buffer.status = 'refused'
    })
    return buffer
  }

  function removeTab(projectId: string, path: string): void {
    const state = states.of(projectId)
    if (!state) return
    const { tabs } = state
    const index = tabs.openPaths.indexOf(path)
    if (index < 0) return
    tabs.openPaths.splice(index, 1)
    state.kept.delete(path)
    // The right neighbour moves into its place; after the last tab it is the left one.
    const neighbour = neighbourAfterClose(tabs.openPaths, index) ?? null
    if (tabs.activePath === path) tabs.activePath = neighbour
    if (state.covered.value === path) state.covered.value = neighbour
    const buffer = state.buffers.get(path)
    if (!buffer) return
    state.buffers.delete(path)
    live.delete(keyOf(buffer))
    forgetPicture(buffer)
    syncWatches()
  }

  /**
   * The file tree moved `path` (a file or a folder) to the Trash. The tabs at or below it close,
   * except those with typed text: they stay, and say that their file lies in the Trash (IDE-189).
   */
  async function trashed(projectId: string, path: string): Promise<void> {
    const state = states.of(projectId)
    if (!state) return
    for (const open of state.tabs.openPaths.filter((each) => isAtOrBelowPath(each, path))) {
      const buffer = state.buffers.get(open)
      // A save that is under way may still settle the text.
      if (buffer) await settled(buffer)
      // Checked and acted on without a wait in between: nothing typed since is lost.
      const current = buffer?.path ?? open
      if (buffer && isLive(buffer) && isUnsaved(buffer)) {
        buffer.trashed = true
        // The file is gone now: the next reading says so, after what was under way.
        void enqueue(buffer, () => refresh(buffer))
      } else if (state.tabs.openPaths.includes(current)) {
        removeTab(projectId, current)
      }
    }
  }

  // --- Across restarts ------------------------------------------------------------------

  /**
   * Gives the files of the last run their tabs again. Like every tab, each is read only when
   * it is shown, and then goes back to its cursor and scroll position.
   */
  function restoreTabs(
    projectId: string,
    files: readonly SessionFile[],
    activePath: string | null,
  ): void {
    const state = states.of(projectId)
    if (!state) return
    const { tabs, kept } = state
    for (const { path, cursor, scroll, rendered } of files) {
      if (tabs.openPaths.includes(path)) continue
      tabs.openPaths.push(path)
      kept.set(path, { cursor, scroll, ...(rendered ? { rendered } : {}) })
    }
    tabs.activePath ??= activePath ?? tabs.openPaths[0] ?? null
  }

  /** The tabs of a project as a restart should bring them back. */
  function sessionOf(projectId: string): Omit<ProjectSession, 'projectId'> {
    const state = states.of(projectId)
    if (!state) return { files: [], activeFile: null }
    const files = state.tabs.openPaths.map((path): SessionFile => {
      const buffer = state.buffers.get(path)
      if (buffer?.status === 'ready') {
        const { line, column, scroll, rendered } = buffer
        return { path, cursor: { line, column }, scroll, ...(rendered ? { rendered } : {}) }
      }
      const place = state.kept.get(path)
      return {
        path,
        cursor: place?.cursor ?? null,
        scroll: place?.scroll ?? null,
        ...(place?.rendered ? { rendered: place.rendered } : {}),
      }
    })
    return { files, activeFile: state.tabs.activePath ?? state.covered.value }
  }

  /**
   * An image of a project as a `data:` URL, with the version of its bytes; null if it cannot be
   * read (gone, too large, outside the project). For the images of a Markdown preview.
   */
  async function readPicture(
    projectId: string,
    path: string,
  ): Promise<{ version: string; url: string } | null> {
    try {
      const file = await window.endurance.editor.readImage(projectId, path)
      return file.kind === 'image' ? { version: file.version, url: file.url } : null
    } catch (cause) {
      console.error(cause)
      return null
    }
  }

  /** Opens an http(s) address in the default browser. */
  async function openExternal(url: string): Promise<void> {
    try {
      await window.endurance.editor.openExternal(url)
    } catch (cause) {
      console.error(cause)
    }
  }

  /** The user's choice between the text and the rendered view of a file (see `rendered`). */
  function setRendered(projectId: string, path: string, rendered: boolean): void {
    const buffer = bufferOf(projectId, path)
    if (buffer?.status === 'ready') buffer.rendered = rendered
  }

  /** The view reports what is at its top now. */
  function scrolled(buffer: FileBuffer, position: ScrollPosition): void {
    const { scroll } = buffer
    if (scroll?.line === position.line && scroll.offset === position.offset) return
    buffer.scroll = position
  }

  // --- Renaming -------------------------------------------------------------------------

  /** Gives a tab and its buffer another path. The buffer stays the same object. */
  function moveTab(projectId: string, from: string, to: string): void {
    const state = states.of(projectId)
    if (!state) return
    const { tabs, buffers, kept } = state
    const wasActive = tabs.activePath === from || tabs.activePath === to
    if (tabs.openPaths.includes(to)) {
      // The tab of a file that is gone. If it was typed into while the rename ran, both stay,
      // and the renamed file keeps its old path, shown as deleted.
      const other = buffers.get(to)
      if (other && isUnsaved(other)) return
      removeTab(projectId, to)
    }
    tabs.openPaths[tabs.openPaths.indexOf(from)] = to
    if (wasActive) tabs.activePath = to
    if (state.covered.value === from) state.covered.value = to
    const place = kept.get(from)
    kept.delete(from)
    if (place) kept.set(to, place)

    const buffer = buffers.get(from)
    if (!buffer) return
    buffers.delete(from)
    live.delete(keyOf(buffer))
    buffer.path = to
    buffers.set(to, buffer)
    live.set(keyOf(buffer), buffer)
    syncWatches()
    const content = contents.get(buffer)
    if (content) {
      apply(buffer, content, renameDocument(to))
      showSyntax(buffer)
    }
    // A picture that is a text file now has to be read as one (a.png to a.txt).
    else if (isPicture(from) && !isPicture(to)) void enqueue(buffer, () => refresh(buffer))
  }

  /**
   * Runs a rename of the file or folder at `from` to `to`, and moves the open tabs along if
   * `rename` says that it worked. They keep their text, cursor and history.
   *
   * While the rename runs, nothing reads or writes the files concerned: what is under way ends
   * before, so that a save cannot create the old path again, and what is asked for meanwhile
   * runs afterwards, with the new path.
   *
   * Does not rename if a tab at the new path (of a file that is gone) holds text that would
   * have to make room.
   */
  async function followRename<Result extends { ok: boolean }>(
    projectId: string,
    from: string,
    to: string,
    rename: () => Promise<Result>,
  ): Promise<Result | TabInTheWay> {
    let release = (): void => {}
    const hold: Hold = {
      projectId,
      paths: [from, to],
      released: new Promise((resolve) => (release = resolve)),
    }
    holds.add(hold)
    try {
      const held = [...(states.of(projectId)?.buffers.values() ?? [])].filter((buffer) =>
        isHeld(hold, buffer),
      )
      await Promise.all(
        held.map((buffer) => {
          const underWay = settled(buffer)
          chains.set(
            buffer,
            underWay.then(() => hold.released),
          )
          return underWay
        }),
      )
      // The tab at the new path may not know yet that its file is gone.
      for (const buffer of held) {
        if (isAtOrBelowPath(buffer.path, to)) await refresh(buffer)
      }
      const inTheWay = stateOf(projectId)?.openPaths.find((path) => {
        const buffer = isAtOrBelowPath(path, to) ? bufferOf(projectId, path) : undefined
        return buffer !== undefined && isUnsaved(buffer)
      })
      if (inTheWay !== undefined) return { ok: false, reason: 'tab-in-the-way', path: inTheWay }

      const result = await rename()
      if (result.ok) {
        const moving = stateOf(projectId)?.openPaths.filter((path) => isAtOrBelowPath(path, from))
        for (const path of moving ?? []) moveTab(projectId, path, to + path.slice(from.length))
      }
      return result
    } finally {
      holds.delete(hold)
      release()
    }
  }

  // --- Asking before text gets lost -----------------------------------------------------

  const prompt = shallowRef<UnsavedPrompt | null>(null)
  let answerPrompt: ((choice: PromptChoice) => void) | null = null

  function ask(question: UnsavedPrompt): Promise<PromptChoice> {
    // One question at a time. A second one counts as "no".
    if (answerPrompt) return Promise.resolve('cancel')
    prompt.value = question
    return new Promise((resolve) => {
      answerPrompt = resolve
    })
  }

  function answer(choice: PromptChoice): void {
    const resolve = answerPrompt
    answerPrompt = null
    prompt.value = null
    resolve?.(choice)
  }

  /**
   * Buffers whose text the user has agreed to lose, in a question about several files, with the
   * revision of that text. Text typed afterwards is not part of the answer and is asked about.
   */
  const agreedToLose = new WeakMap<FileBuffer, number>()
  const mustAsk = (buffer: FileBuffer): boolean =>
    isUnsaved(buffer) && agreedToLose.get(buffer) !== buffer.revision

  /**
   * The one question before several tabs close together (IDE-192): all the files among `paths`
   * that hold unsaved text are in it. "Abbrechen" keeps every tab, "Verwerfen" lets the tabs go
   * without asking again, "Speichern" saves them first. Resolves to whether the tabs may close
   * now; false also if a file could not be saved, which is then shown.
   */
  async function confirmClosing(projectId: string, paths: readonly string[]): Promise<boolean> {
    const buffers = paths.flatMap((path) => bufferOf(projectId, path) ?? [])
    await Promise.all(buffers.filter(isUnsaved).map(settled))
    const unsaved = buffers.filter((buffer) => isLive(buffer) && isUnsaved(buffer))
    if (unsaved.length === 0) return true
    // So that the user sees what the question is about.
    const [first] = unsaved
    if (first) openFile(projectId, first.path)
    const canSave = unsaved.every((buffer) => buffer.disk === null)
    const single = unsaved.length === 1 && first
    const choice = await ask({
      title: single
        ? t(canSave ? 'editor.prompt.saveTitle' : 'editor.prompt.closeAnywayTitle', {
            name: nameOf(first.path),
          })
        : t('editor.prompt.manyTitle', { count: unsaved.length }),
      message: t(canSave ? 'editor.prompt.saveMessage' : 'editor.prompt.closeAnywayMessage'),
      files: unsaved.map((buffer) => nameOf(buffer.path)),
      canSave,
    })
    if (choice === 'cancel') return false
    if (choice === 'discard') {
      for (const buffer of unsaved) agreedToLose.set(buffer, buffer.revision)
      return true
    }
    for (const buffer of unsaved) await save(projectId, buffer.path)
    const left = unsaved.find((buffer) => isLive(buffer) && isUnsaved(buffer))
    if (left) openFile(projectId, left.path)
    return left === undefined
  }

  /** Closes a file tab, after asking if that would lose text. Resolves to whether it did. */
  async function closeFile(projectId: string, path: string): Promise<boolean> {
    const buffer = bufferOf(projectId, path)
    /** A rename in the tree can move the tab while this waits. */
    const current = (): string => buffer?.path ?? path
    if (buffer && mustAsk(buffer)) {
      // A save that is running may settle it.
      await settled(buffer)
      if (!isLive(buffer)) return true
    }
    if (buffer && mustAsk(buffer)) {
      // So that the user sees what the question is about.
      openFile(projectId, current())
      const name = nameOf(current())
      const choice = await ask({
        title:
          buffer.disk === null
            ? t('editor.prompt.saveTitle', { name })
            : t('editor.prompt.closeAnywayTitle', { name }),
        message:
          buffer.disk === null
            ? t('editor.prompt.saveMessage')
            : t('editor.prompt.closeAnywayMessage'),
        files: [name],
        canSave: buffer.disk === null,
      })
      if (choice === 'cancel') return false
      if (choice === 'save' && !(await save(projectId, current()))) return false
    }
    removeTab(projectId, current())
    return true
  }

  function closeActiveFile(): void {
    const project = projects.active
    if (!project || prompt.value) return
    const path = stateOf(project.id)?.activePath
    if (path) void closeFile(project.id, path)
    else for (const close of [...closeCovering]) close(project.id)
  }

  const unsavedIn = (projectId: string): FileBuffer[] =>
    [...(states.of(projectId)?.buffers.values() ?? [])].filter(isUnsaved)

  /**
   * The files of a project that hold typed text which is not saved, as absolute paths. Reactive:
   * the project tab and the report to the main process follow it. The question before a project
   * closes is `stores/closing.ts`.
   */
  const unsavedPathsOf = (projectId: string): string[] =>
    unsavedIn(projectId).map(({ path }) => path)

  const hasUnsaved = (): boolean => [...live.values()].some(isUnsaved)

  /**
   * The files of a project that hold text which is nowhere else, as absolute paths. For what is
   * about to change files on disk (switching branches): their text stays in the editor, but
   * the user should know. A save that is under way may settle a file, so it is waited for.
   */
  async function unsavedFiles(projectId: string): Promise<string[]> {
    await Promise.all(unsavedIn(projectId).map(settled))
    return unsavedIn(projectId).map(({ path }) => path)
  }

  /**
   * Starts listening to the main process, and keeps the page from being unloaded while text is
   * unsaved. Call once; returns the way to stop.
   */
  function connect(): () => void {
    const bridge = window.endurance.editor
    const stopChanges = bridge.onChanged(({ projectId, path }) => {
      const buffer = bufferOf(projectId, path)
      if (buffer) void enqueue(buffer, () => refresh(buffer))
    })
    // ⌘W comes from the menu, also while the project chooser lies over the workbench. It goes
    // to the tabs of the area with the focus, and without such an area to the file tabs.
    const stopCloseTab = bridge.onCloseTab(() => {
      if (!isModalOpen() && !closeFocusedTab()) closeActiveFile()
    })
    // Closing the window, quitting and reloading all come through here. The main process then
    // asks the user (main/editor/unload.ts).
    const guardUnload = (event: BeforeUnloadEvent): void => {
      if (!hasUnsaved()) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', guardUnload)
    // After a reload of the page, the main process still has the list from before.
    syncWatches()
    // Only the files of the project in front are looked at, and none while the window is
    // hidden; coming back, the main process looks at them all at once (IDE-181).
    const tellFocus = (): void =>
      bridge.focus(isPageHidden() ? null : projects.activeId)
    const stopFocus = watch(() => projects.activeId, tellFocus)
    window.addEventListener('visibilitychange', tellFocus)
    tellFocus()
    return () => {
      stopFocus()
      window.removeEventListener('visibilitychange', tellFocus)
      stopChanges()
      stopCloseTab()
      window.removeEventListener('beforeunload', guardUnload)
    }
  }

  return {
    stateOf,
    openFile,
    onCloseCovering,
    coverFiles,
    uncoverFiles,
    restoreTabs,
    sessionOf,
    scrolled,
    setRendered,
    readPicture,
    openExternal,
    showFile,
    focusRequestsOf,
    followRename,
    bufferOf,
    ensureBuffer,
    stateOfBuffer,
    fileTextOf,
    editableText,
    editText,
    attach,
    detach,
    sync,
    save,
    keepMine,
    takeDisk,
    closeFile,
    confirmClosing,
    closeActiveFile,
    hasUnsaved,
    unsavedPathsOf,
    prompt: computed(() => prompt.value),
    ask,
    answer,
    connect,
    unsavedFiles,
    trashed,
  }
})
