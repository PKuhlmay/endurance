<script setup lang="ts">
import { setDiagnosticsEffect } from '@codemirror/lint'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import type { GitBlame } from '../../../../shared/git-blame'
import { serverFor } from '../../../../shared/language'
import type { ScrollPosition } from '../../../../shared/state'
import {
  blameCommitEvent,
  setBlameEntries,
  showBlameColumn,
  type BlameCommitDetail,
} from '../../editor/git-blame'
import { showGitBase } from '../../editor/git-lines'
import { languageSupport } from '../../editor/language'
import { completionList } from '../../editor/lsp/completion'
import { runScriptEvent, type RunScriptDetail } from '../../editor/package-scripts'
import { useEditorStore, type FileBuffer } from '../../stores/editor'
import { useFontsStore } from '../../stores/fonts'
import { useGitBlameStore } from '../../stores/git-blame'
import { useGitMarkersStore } from '../../stores/git-markers'
import { useLanguageStore } from '../../stores/language'
import { useTerminalStore } from '../../stores/terminal'

/**
 * The CodeMirror view of one project. It shows one buffer at a time. Text, cursor and history
 * of every buffer are kept in the store, and so is the scroll position while it is not shown.
 */
const props = defineProps<{
  /** The buffer of the active tab, if there is one. */
  buffer: FileBuffer | undefined
  /** Whether this project is in front. */
  active: boolean
  /** A rendered view of the text lies over the editor. It keeps its place, but is not seen. */
  covered?: boolean
}>()

const editor = useEditorStore()
const markers = useGitMarkersStore()
const blame = useGitBlameStore()
const language = useLanguageStore()
const terminals = useTerminalStore()
const host = useTemplateRef<HTMLElement>('host')

let view: EditorView | null = null
let shown: FileBuffer | null = null
let wantsFocus = false
/** Counts the calls of `connectToServer`; only the newest one is let to change the view. */
let connecting = 0

// With room to spare around the first character, so that the view ends up all the way there.
const toTheTop = () =>
  EditorView.scrollIntoView(0, { y: 'start', x: 'start', yMargin: 100, xMargin: 100 })

/** What is at the top of the view, as a restart keeps it. */
function topOf(target: EditorView): ScrollPosition {
  const height = target.scrollDOM.scrollTop - target.documentPadding.top
  const block = target.lineBlockAtHeight(height)
  return {
    line: target.state.doc.lineAt(block.from).number,
    offset: Math.round(height - block.top),
  }
}

/** Puts that back at the top, once the view has measured the new text. */
function scrollToTop(target: EditorView, { line, offset }: ScrollPosition): void {
  const { from } = target.state.doc.line(line)
  target.requestMeasure({
    read: () => target.lineBlockAt(from).top + target.documentPadding.top + offset,
    write: (scrollTop) => {
      target.scrollDOM.scrollTop = scrollTop
    },
  })
}

// A new font size changes the height of every line. The line at the top stays at the top (IDE-175):
// its place is taken before the size is applied, which a synchronous watcher still sees.
// Another step before the view has settled would read a place that is already off, so the line is
// kept until things have been quiet for a moment.
const fonts = useFontsStore()
let fontAnchor: ScrollPosition | null = null
let fontAnchorTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => fonts.sizes.editor,
  () => {
    const current = view
    if (!current) return
    const top = (fontAnchor ??= topOf(current))
    clearTimeout(fontAnchorTimer)
    fontAnchorTimer = setTimeout(() => (fontAnchor = null), 400)
    void nextTick().then(() => {
      if (view !== current) return
      // The view measures again and keeps looking for the line until the heights have settled;
      // the lines that were never on the screen only have an estimated height until then.
      current.dispatch({
        effects: EditorView.scrollIntoView(current.state.doc.line(top.line).from, {
          y: 'start',
          yMargin: 0,
        }),
      })
    })
  },
  { flush: 'sync' },
)

// Scrolling fires an event for every wheel step and frame; the place is looked up and stored once
// per frame (IDE-183).
let scrollFrame = 0
function reportScroll(): void {
  scrollFrame = 0
  if (view && shown) editor.scrolled(shown, topOf(view))
}
function onScroll(): void {
  scrollFrame ||= requestAnimationFrame(reportScroll)
}

/** A click on the play icon of a package.json script. The file on disk is what runs. */
function onRunScript(event: Event): void {
  if (!shown) return
  const { name } = (event as CustomEvent<RunScriptDetail>).detail
  terminals.runScript(shown.projectId, shown.path, name)
}

/** A click on an entry of the blame column: the history shows that commit. */
function onBlameCommit(event: Event): void {
  if (!shown) return
  const { commit } = (event as CustomEvent<BlameCommitDetail>).detail
  void blame.showCommit(shown.projectId, commit)
}

/** After typing, blame is read again once the typing pauses for this long. */
const blameSettleMs = 400
let blameReads = 0
let blameTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Brings the blame column of the shown buffer together with the choice for its tab: switched on
 * or off, and with the entries for the text as it is now, saved or not. Called when the buffer,
 * the choice, or what git says changes. An answer for text that has changed meanwhile is dropped:
 * the change has asked for another read.
 */
async function updateBlame(): Promise<void> {
  clearTimeout(blameTimer)
  const target = shown
  const current = view
  if (!current || !target) return
  const read = ++blameReads
  const wanted = blame.isShown(target)
  showBlameColumn(current, wanted)
  const content = editor.fileTextOf(target)
  if (!wanted || !content) {
    setBlameEntries(current, null)
    return
  }
  const doc = current.state.doc
  let result: GitBlame | null
  try {
    result = await window.endurance.git.readBlame(target.projectId, target.path, content)
  } catch (cause) {
    console.error(cause)
    result = null
  }
  if (read !== blameReads || view !== current || shown !== target || current.state.doc !== doc) return
  setBlameEntries(current, result)
}

function updateBlameSoon(): void {
  clearTimeout(blameTimer)
  blameTimer = setTimeout(() => void updateBlame(), blameSettleMs)
}

/** Keeps what the view holds about the buffer it shows now. */
function release(): void {
  clearTimeout(blameTimer)
  // The place of the file that is let go, as the view has it now.
  if (scrollFrame) {
    cancelAnimationFrame(scrollFrame)
    reportScroll()
  }
  connecting += 1
  if (view && shown) {
    // The server knows a file only while it is shown, and a state that is kept has no
    // underlines of a server that may not be there when it comes back.
    view.dispatch({ effects: [languageSupport.reconfigure([]), setDiagnosticsEffect.of([])] })
    editor.detach(shown, view, view.scrollSnapshot())
  }
  shown = null
}

/**
 * Connects the shown file to the language server of its project, which starts for the first
 * file that it takes. Also for a file whose server was replaced or whose name changed.
 * `retry`: the user has just brought the file to the front, so a failed server gets a new start.
 */
async function connectToServer(retry: boolean): Promise<void> {
  const target = shown
  const current = view
  if (!current || !target) return
  const call = ++connecting
  const support = await language.supportFor(target.projectId, target.path, retry)
  // The user may have gone elsewhere while the server started, or a newer call took over.
  if (call !== connecting || view !== current || shown !== target) return
  current.dispatch({ effects: languageSupport.reconfigure(support ?? []) })
}

/**
 * Tells the view what the file shown is compared with, for the tint of new and changed lines.
 * Called when the buffer changes, and when git's answer may have: a commit, a branch switch.
 */
async function compareWithCommit(): Promise<void> {
  const target = shown
  if (!view || !target) return
  const key = markers.baseKeyOf(target)
  const text = await markers.committedTextOf(target)
  // The user may have gone elsewhere, or git may have moved on, while the text was read.
  if (view && shown === target && markers.baseKeyOf(target) === key) showGitBase(view, text)
}

function show(): void {
  if (!view) return
  const next = props.buffer?.status === 'ready' ? props.buffer : null
  // A file that is refused or a picture never takes the cursor: a request for it must not wait
  // for the next file, which the user would then have the focus pulled into (IDE-149).
  if (props.buffer && props.buffer.status !== 'loading' && !next) wantsFocus = false
  if (next === shown) return
  release()
  const taken = next ? editor.attach(next, view) : undefined
  // Also the empty state has the completion list: a timer of the one before may still run.
  view.setState(taken?.state ?? EditorState.create({ extensions: [completionList] }))
  if (!next || !taken) return
  shown = next
  // The view still is scrolled to where the buffer before was.
  if (!taken.scroll && taken.top) scrollToTop(view, taken.top)
  else view.dispatch({ effects: taken.scroll ?? toTheTop() })
  // Also when nothing has the focus, so that typing works right after a file was opened.
  if (props.active && (wantsFocus || document.activeElement === document.body)) view.focus()
  wantsFocus = false
  void compareWithCommit()
  void updateBlame()
  void connectToServer(true)
}

onMounted(() => {
  if (!host.value) return
  view = new EditorView({
    parent: host.value,
    dispatchTransactions: (transactions, target) => {
      target.update(transactions)
      if (shown) editor.sync(shown, target.state)
      if (shown && blame.isShown(shown) && transactions.some((each) => each.docChanged)) {
        updateBlameSoon()
      }
    },
  })
  view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
  view.dom.addEventListener(runScriptEvent, onRunScript)
  view.dom.addEventListener(blameCommitEvent, onBlameCommit)
  show()
})
onBeforeUnmount(() => {
  clearTimeout(fontAnchorTimer)
  view?.scrollDOM.removeEventListener('scroll', onScroll)
  view?.dom.removeEventListener(runScriptEvent, onRunScript)
  view?.dom.removeEventListener(blameCommitEvent, onBlameCommit)
  release()
  view?.destroy()
  view = null
})

watch([() => props.buffer, () => props.buffer?.status], show, { flush: 'post' })

/** Changes when the server of the shown file got a new client, or when the file got a new name. */
const serverKey = computed(() => {
  const target = props.buffer
  const server = target ? serverFor(target.path) : null
  if (!target || server === null) return null
  return `${target.path}\n${String(language.viewOf(target.projectId, server)?.epoch)}`
})
watch(serverKey, () => void connectToServer(false), { flush: 'post' })

/** Changes with git's status of the shown file, not with what is typed. */
const commitKey = computed(() => (props.buffer ? markers.baseKeyOf(props.buffer) : null))
watch(commitKey, () => {
  void compareWithCommit()
  void updateBlame()
})

/** The user switched the blame column on or off for this tab. */
const blameShown = computed(() => (props.buffer ? blame.isShown(props.buffer) : false))
watch(blameShown, () => void updateBlame(), { flush: 'post' })
/** A save: read again, as a commit or a pull would (the text is the same, so is the answer). */
watch(
  () => props.buffer?.dirty,
  (dirty) => {
    if (dirty === false && blameShown.value) void updateBlame()
  },
)

// Switching the project tab hides the view, which takes the focus away. Give it back.
let hadFocus = false
watch(
  () => props.active,
  async (active) => {
    if (!active) {
      hadFocus = view?.hasFocus ?? false
      return
    }
    await nextTick()
    if (hadFocus && document.activeElement === document.body) view?.focus()
    view?.requestMeasure()
  },
)

defineExpose({
  /** Puts the cursor into the editor, now or as soon as the file is there. */
  focus(): void {
    if (shown && shown === props.buffer) view?.focus()
    else wantsFocus = !props.buffer || props.buffer.status === 'loading' || props.buffer.status === 'ready'
  },
})
</script>

<template>
  <div
    ref="host"
    class="code-view"
    :class="{ 'code-view--empty': buffer?.status !== 'ready' || covered }"
  />
</template>

<style scoped>
.code-view {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* The empty editor behind a message. It keeps its size, so that it can measure. */
.code-view--empty {
  visibility: hidden;
}
</style>
