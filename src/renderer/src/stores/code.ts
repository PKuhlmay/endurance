/**
 * What the code features do beyond the editor view (IDE-39): opening the place of a definition,
 * the list of usages in the sidebar, a rename across files, and the notice about each of them.
 * The editor side is in `editor/lsp/`; this is what it calls.
 */
import { LSPPlugin } from '@codemirror/lsp-client'
import { ChangeSet, EditorSelection, Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { defineStore } from 'pinia'
import { markRaw, onScopeDispose, reactive } from 'vue'
import type { DiskFile, FileText, SaveResult } from '../../../shared/editor'
import { baseName, inRootSpelling, isAtOrBelowPath, relativePath } from '../../../shared/paths'
import type { FileHits, SearchHit } from '../../../shared/search'
import { documentOf } from '../editor/document'
import type { CodeActions } from '../editor/lsp/features'
import { requestDefinition } from '../editor/lsp/definition'
import { pathOfUri } from '../editor/lsp/paths'
import type { RenameTarget } from '../editor/lsp/rename-box'
import { planRename, type FileEdits, type RenamePlan } from '../editor/lsp/rename-plan'
import type { Location, Position, TextEdit, WorkspaceEdit } from '../editor/lsp/types'
import { t } from '../i18n'
import { useEditorStore, type FileBuffer, type TextPosition } from './editor'
import { createProjectStates } from './project-state'
import { useProjectsStore } from './projects'
import { useSearchStore } from './search'
import { shortcutKeys } from '../platform'

/** The usages of a name, in the shape of the results of the project search. */
export interface UsagesState {
  status: 'idle' | 'searching' | 'done' | 'failed'
  /** The name that they are of. */
  symbol: string
  files: readonly FileHits[]
  total: number
  /** What was left out, in German. */
  notice: string | null
  error: string | null
}

/** A message above the editor about what a code feature did or could not do. */
export interface CodeNotice {
  tone: 'info' | 'error'
  text: string
  /** What the language server said, in its own words. */
  details: string | null
}

interface CodeState {
  usages: UsagesState
  notice: CodeNotice | null
  /** Where "Gehe zu Definition" jumped from, the last one at the end (IDE-196). Not saved. */
  back: (TextPosition & { path: string })[]
}

/** How many places "Zurück" remembers per project. */
export const maxBackPlaces = 50

/** More usages than this are cut off, so that the list stays quick to build and to read. */
export const maxUsages = 1000

const previewLength = 240

/** The text of a failed request: lsp-client rejects with the plain JSON-RPC error, not an Error. */
function reasonOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message)
  }
  return String(error)
}

/** The line, shortened around the match and without its indentation. */
function previewOf(text: string, from: number, to: number): Pick<SearchHit, 'preview' | 'start' | 'end'> {
  const indent = text.length - text.trimStart().length
  const begin = Math.min(Math.max(indent, from - 60), from)
  const shown = text.slice(begin, begin + previewLength).trimEnd()
  const lead = begin > indent ? '…' : ''
  const start = lead.length + from - begin
  return {
    preview: lead + shown,
    start,
    end: Math.min(lead.length + to - begin, lead.length + shown.length),
  }
}

/** The changes of a file, or null if the server's positions do not fit its text. */
function changesOf(doc: Text, edits: readonly TextEdit[]): ChangeSet | null {
  const offset = ({ line, character }: Position): number | null => {
    if (line < 0 || line >= doc.lines) return null
    const found = doc.line(line + 1)
    return character < 0 || character > found.length ? null : found.from + character
  }
  const changes: { from: number; to: number; insert: string }[] = []
  for (const edit of edits) {
    const from = offset(edit.range.start)
    const to = offset(edit.range.end)
    if (from === null || to === null || to < from) return null
    changes.push({ from, to, insert: edit.newText })
  }
  return ChangeSet.of(changes, doc.length)
}

type Applied = { ok: true; files: number; unsaved: boolean } | { ok: false; message: string }

export const useCodeStore = defineStore('code', () => {
  const projects = useProjectsStore()
  const editor = useEditorStore()
  const search = useSearchStore()
  /** Counts the searches for usages of a project. */
  const requests = new Map<CodeState, number>()

  const states = createProjectStates((): CodeState => {
    const state = reactive<CodeState>({
      usages: { status: 'idle', symbol: '', files: markRaw([]), total: 0, notice: null, error: null },
      notice: null,
      back: [],
    })
    onScopeDispose(() => {
      requests.delete(state)
    })
    return state
  })

  /** `details` is what the language server said; the notice shows it under "Details". */
  function notify(
    projectId: string,
    tone: CodeNotice['tone'],
    text: string,
    details: string | null = null,
  ): void {
    const state = states.of(projectId)
    if (state) state.notice = { tone, text, details }
  }

  // A note about what happened goes by itself (`CodeNotice.vue` times it, and waits while the
  // pointer or the focus is on it); an error stays until it is dismissed.
  function dismissNotice(projectId: string): void {
    const state = states.of(projectId)
    if (state) state.notice = null
  }

  // --- Definition -----------------------------------------------------------------------

  /** Remembers the place that a jump leaves, so that "Zurück" can return to it (IDE-196). */
  function rememberPlace(projectId: string, path: string, line: number, column: number): void {
    const state = states.of(projectId)
    if (!state) return
    state.back.push({ path, line, column, length: 0 })
    if (state.back.length > maxBackPlaces) state.back.shift()
  }

  /** The place before the last jump, or a notice that there is none. */
  function goBack(projectId: string): void {
    const place = states.of(projectId)?.back.pop()
    if (!place) {
      notify(projectId, 'info', t('code.back.none'))
      return
    }
    const { path, ...position } = place
    editor.showFile(projectId, path, position)
  }

  async function goToDefinition(projectId: string, view: EditorView, pos: number): Promise<void> {
    const project = projects.find(projectId)
    const plugin = LSPPlugin.get(view)
    if (!project || !plugin) return
    const { client } = plugin
    // Spelled like the project's paths, so that one file has one tab (IDE-117).
    const pathIn = (uri: string): string | null => {
      const path = pathOfUri(uri)
      return path === null ? null : inRootSpelling(project.root, path)
    }
    const currentPath = pathIn(plugin.uri)
    try {
      client.sync()
      await client.withMapping(async (mapping) => {
        const targets = await requestDefinition(view, pos)
        const inProject = targets.find((target) => {
          const path = pathOfUri(target.uri)
          return path !== null && isAtOrBelowPath(path, project.root)
        })
        const target = inProject ?? targets[0]
        if (!target) {
          notify(projectId, 'info', t('code.definition.none'))
          return
        }
        const path = pathIn(target.uri)
        if (!inProject || path === null) {
          notify(
            projectId,
            'info',
            path
              ? t('code.definition.outsideAt', { path })
              : t('code.definition.outside'),
          )
          return
        }
        const { start, end } = target.range
        // "Zurück" returns to the cursor as it was before the jump.
        if (currentPath !== null) {
          const head = view.state.selection.main.head
          const line = view.state.doc.lineAt(head)
          rememberPlace(projectId, currentPath, line.number, head - line.from + 1)
        }
        if (path === currentPath && LSPPlugin.get(view)?.uri === plugin.uri) {
          // The text may have changed while the server answered.
          const toOffset = (position: Position): number =>
            mapping.getMapping(plugin.uri)
              ? mapping.mapPosition(plugin.uri, position)
              : plugin.fromPosition(position, view.state.doc)
          const from = toOffset(start)
          const to = Math.max(from, toOffset(end))
          view.dispatch({
            selection: EditorSelection.single(to, from),
            effects: EditorView.scrollIntoView(from, { y: 'center' }),
            userEvent: 'select.definition',
          })
          view.focus()
          return
        }
        editor.showFile(projectId, path, {
          line: start.line + 1,
          column: start.character + 1,
          length: end.line === start.line ? end.character - start.character : 0,
        })
      })
    } catch (error) {
      notify(projectId, 'error', t('code.definition.failed'), reasonOf(error))
    }
  }

  // --- Usages ---------------------------------------------------------------------------

  /** The lines of a file, from its buffer if it is open, else from the disk. */
  async function linesOf(projectId: string, path: string): Promise<((line: number) => string) | null> {
    const buffer = editor.bufferOf(projectId, path)
    const doc = buffer ? editor.stateOfBuffer(buffer)?.doc : undefined
    if (doc) return (line) => (line < doc.lines ? doc.line(line + 1).text : '')
    try {
      const file = await window.endurance.editor.read(projectId, path)
      if (file.kind !== 'text') return null
      const lines = file.text.split('\n')
      return (line) => lines[line] ?? ''
    } catch {
      return null
    }
  }

  async function findUsages(projectId: string, view: EditorView): Promise<void> {
    const project = projects.find(projectId)
    const state = states.of(projectId)
    const plugin = LSPPlugin.get(view)
    if (!project || !state || !plugin) return
    const word = view.state.wordAt(view.state.selection.main.head)
    const { usages } = state
    usages.status = 'searching'
    usages.symbol = word ? view.state.sliceDoc(word.from, word.to) : ''
    usages.files = markRaw([])
    usages.total = 0
    usages.notice = null
    usages.error = null
    // Only the answer to the newest question counts, and only while the project is the same.
    const request = (requests.get(state) ?? 0) + 1
    requests.set(state, request)
    const isCurrent = (): boolean => states.of(projectId) === state && requests.get(state) === request
    search.showView(projectId, 'usages')
    try {
      plugin.client.sync()
      const answer = await plugin.client.request<object, Location[] | null>(
        'textDocument/references',
        {
          textDocument: { uri: plugin.uri },
          position: plugin.toPosition(view.state.selection.main.head),
          context: { includeDeclaration: true },
        },
      )
      if (!isCurrent()) return

      const byPath = new Map<string, Location[]>()
      let outside = 0
      let counted = 0
      let cut = false
      for (const location of answer ?? []) {
        const named = pathOfUri(location.uri)
        if (named === null || !isAtOrBelowPath(named, project.root)) {
          outside++
          continue
        }
        if (counted >= maxUsages) {
          cut = true
          continue
        }
        counted++
        const path = inRootSpelling(project.root, named)
        byPath.set(path, [...(byPath.get(path) ?? []), location])
      }

      const files: FileHits[] = []
      for (const [path, locations] of byPath) {
        const lineOf = await linesOf(projectId, path)
        const hits = [...locations]
          .sort(
            (a, b) =>
              a.range.start.line - b.range.start.line ||
              a.range.start.character - b.range.start.character,
          )
          .map((location): SearchHit => {
            const { start, end } = location.range
            const text = lineOf?.(start.line) ?? ''
            const to = end.line === start.line ? end.character : text.length
            return {
              line: start.line + 1,
              column: start.character + 1,
              length: to - start.character,
              ...previewOf(text, start.character, to),
            }
          })
        files.push({ path: relativePath(project.root, path) ?? path, hits, truncated: false })
      }
      files.sort((a, b) => a.path.localeCompare(b.path))
      if (!isCurrent()) return

      usages.files = markRaw(files)
      usages.total = counted
      const notices: string[] = []
      if (cut) notices.push(t('code.usages.cut', { limit: String(maxUsages) }))
      if (outside > 0) {
        notices.push(t('code.usages.outside', { count: String(outside) }))
      }
      usages.notice = notices.join(' ') || null
      usages.status = 'done'
    } catch (error) {
      if (!isCurrent()) return
      usages.status = 'failed'
      usages.error = t('code.usages.failed', { reason: reasonOf(error) })
    }
  }

  // --- Rename ---------------------------------------------------------------------------

  /**
   * Applies the edits of a rename to all its files, or to none. Files that are open change in
   * the editor (the history has them, they are unsaved afterwards); the others are written
   * through the editor domain, which only replaces a file that is still as it was read. If a
   * file cannot be written, the ones before it are written back.
   */
  async function applyEdits(projectId: string, files: FileEdits[]): Promise<Applied> {
    const fail = (message: string): Applied => ({
      ok: false,
      message: t('code.rename.nothingChanged', { message }),
    })
    const open: { buffer: FileBuffer; doc: Text; changes: ChangeSet }[] = []
    const closed: {
      path: string
      version: string
      before: FileText
      after: FileText
    }[] = []

    for (const file of files) {
      const name = baseName(file.path)
      const buffer = editor.bufferOf(projectId, file.path)
      if (buffer) {
        const editable = await editor.editableText(buffer)
        if (!editable) return fail(t('code.rename.locked', { name }))
        // The server knows a file that is not in front only as it is on disk.
        if (buffer.disk !== null || (!editable.shown && buffer.dirty)) {
          return fail(t('code.rename.unsaved', { name }))
        }
        const changes = changesOf(editable.doc, file.edits)
        if (!changes) return fail(t('code.rename.mismatch', { name }))
        open.push({ buffer, doc: editable.doc, changes })
        continue
      }
      let disk: DiskFile
      try {
        disk = await window.endurance.editor.read(projectId, file.path)
      } catch {
        return fail(t('code.rename.unreadable', { name }))
      }
      if (disk.kind !== 'text') return fail(t('code.rename.notText', { name }))
      const doc = documentOf(disk)
      const changes = changesOf(doc, file.edits)
      if (!changes) return fail(t('code.rename.mismatch', { name }))
      closed.push({
        path: file.path,
        version: disk.version,
        before: { text: disk.text, eol: disk.eol, bom: disk.bom },
        after: { text: changes.apply(doc).toString(), eol: disk.eol, bom: disk.bom },
      })
    }

    const written: { path: string; version: string; before: FileText; after: FileText }[] = []
    /** Puts back what was written, newest first. Names the files that could not be put back. */
    const undoWrites = async (): Promise<string[]> => {
      const stuck: string[] = []
      for (const item of [...written].reverse()) {
        try {
          const result = await window.endurance.editor.write(projectId, item.path, item.before, item.version)
          if (result.kind !== 'saved') stuck.push(baseName(item.path))
        } catch {
          stuck.push(baseName(item.path))
        }
      }
      return stuck
    }
    /** Why the rename was given up, and which files could not be put back. */
    const aborted = (reason: string, stuck: string[]): Applied => ({
      ok: false,
      message:
        stuck.length === 0
          ? t('code.rename.aborted', { reason })
          : t('code.rename.abortedStuck', { reason, files: stuck.join(', ') }),
    })
    for (const item of closed) {
      let result: SaveResult
      try {
        result = await window.endurance.editor.write(projectId, item.path, item.after, item.version)
      } catch {
        result = { kind: 'failed', reason: 'unknown' }
      }
      if (result.kind === 'saved') {
        written.push({ ...item, version: result.version })
        continue
      }
      const undone = await undoWrites()
      const name = baseName(item.path)
      const reason =
        result.kind === 'conflict'
          ? t('code.rename.conflict', { name })
          : t('code.rename.unwritable', { name })
      return aborted(reason, undone)
    }

    // From here nothing waits: what was checked is what is changed.
    const stale = open.find(({ buffer, doc }) => editor.stateOfBuffer(buffer)?.doc.eq(doc) !== true)
    if (stale) {
      const undone = await undoWrites()
      return aborted(t('code.rename.changedMeanwhile', { name: baseName(stale.buffer.path) }), undone)
    }
    for (const { buffer, changes } of open) editor.editText(buffer, { changes, userEvent: 'input.rename' })
    return { ok: true, files: files.length, unsaved: open.length > 0 }
  }

  async function rename(
    projectId: string,
    view: EditorView,
    target: RenameTarget,
    newName: string,
  ): Promise<void> {
    const project = projects.find(projectId)
    const plugin = LSPPlugin.get(view)
    if (!project || !plugin) return
    const before = view.state.doc
    // Not at the first character of the word: right after `{{ ` in a Vue template, that spot
    // is also a helper of the compiler in node_modules, and the server renames that as well.
    const position = plugin.toPosition(Math.min(target.from + 1, target.to))
    try {
      plugin.client.sync()
      const answer = await plugin.client.request<object, WorkspaceEdit | null>('textDocument/rename', {
        textDocument: { uri: plugin.uri },
        position,
        newName,
      })
      if (LSPPlugin.get(view)?.uri !== plugin.uri || !view.state.doc.eq(before)) {
        notify(projectId, 'error', t('code.rename.textChanged'))
        return
      }
      const plan: RenamePlan = planRename(answer, project.root)
      if (!plan.ok) {
        notify(projectId, 'error', plan.message)
        return
      }
      // Files that are not open are written at once: the user sees which, and how many places.
      const unopened = plan.files.filter((file) => !editor.bufferOf(projectId, file.path))
      if (unopened.length > 0) {
        const placesIn = (edits: readonly TextEdit[]): string =>
          t('code.rename.places', { count: edits.length })
        const choice = await editor.ask({
          title: t('code.rename.askTitle', { name: target.name, newName }),
          message: t('code.rename.askMessage', {
            places: placesIn(plan.files.flatMap((file) => file.edits)),
            files: t('code.rename.files', { count: plan.files.length }),
            closed: unopened.length,
          }),
          files: unopened.map((file) =>
            t('code.rename.askItem', {
              file: relativePath(project.root, file.path) ?? baseName(file.path),
              places: placesIn(file.edits),
            }),
          ),
          canSave: true,
          proceed: t('code.rename.askProceed'),
        })
        if (choice !== 'save') return
        // The question took time: the text must still be what the server renamed in.
        if (LSPPlugin.get(view)?.uri !== plugin.uri || !view.state.doc.eq(before)) {
          notify(projectId, 'error', t('code.rename.textChanged'))
          return
        }
      }
      const applied = await applyEdits(projectId, plan.files)
      if (!applied.ok) {
        notify(projectId, 'error', applied.message)
        return
      }
      const done = {
        name: target.name,
        files: t('code.rename.files', { count: applied.files }),
        newName,
      }
      notify(
        projectId,
        'info',
        applied.unsaved
          ? t('code.rename.doneUnsaved', {
              ...done,
              note: t('code.rename.unsavedNote', { shortcut: shortcutKeys('save') }),
            })
          : t('code.rename.done', done),
      )
    } catch (error) {
      notify(projectId, 'error', t('code.rename.failed'), reasonOf(error))
    }
  }

  /** What the editor's keys call, for the client of one project. */
  function actionsFor(projectId: string): CodeActions {
    return {
      goToDefinition: (view, pos) => void goToDefinition(projectId, view, pos),
      findUsages: (view) => void findUsages(projectId, view),
      rename: (view, target, newName) => void rename(projectId, view, target, newName),
      goBack: () => goBack(projectId),
    }
  }

  /** To read from outside the store; changes go through the actions. */
  const stateOf: (projectId: string) => Readonly<CodeState> | undefined = states.of

  return { stateOf, dismissNotice, actionsFor, applyEdits, rememberPlace, goBack }
})
