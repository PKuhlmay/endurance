<script setup lang="ts">
import { selectAll } from '@codemirror/commands'
import { MergeView } from '@codemirror/merge'
import { EditorState, Text, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { diffByLines } from '../../git/diff-lines'
import {
  describeChunk,
  hasCollapsedStretch,
  stepChange,
  type Side,
} from '../../git/diff-navigation'
import { diffTheme } from '../../git/diff-theme'
import { germanPhrases } from '../../editor/german'
import { t } from '../../i18n'
import { isSyntaxLoaded, loadSyntax, syntaxOf } from '../../editor/languages'
import { werkbankTheme } from '../../editor/theme'
import { cursorBlinkRate, prefersReducedMotion } from '../../reduced-motion'

/** The two versions of a file side by side, only for reading. */
const props = defineProps<{
  /** Null if there is no file on that side. */
  before: string | null
  after: string | null
  /** Their paths, for the languages. */
  beforePath: string
  afterPath: string
  /** What each side is called to assistive technology, with the version it shows. */
  beforeLabel: string
  afterLabel: string
  /** Where to be scrolled to. */
  scrollTop: number
  /** Whether the unchanged stretches are shown too, and not folded away (IDE-168). */
  expanded: boolean
}>()
const emit = defineEmits<{
  scrolled: [top: number]
  /** Whether the places that differ are too many to be marked one by one. */
  coarse: [coarse: boolean]
  /** Whether there are unchanged stretches that are folded away. */
  collapsible: [collapsible: boolean]
  /** What a jump to a change says, for a live region (IDE-169). */
  announce: [text: string]
}>()

/** How many lines around a change stay in view, and how many a folded stretch needs at least. */
const collapse = { margin: 3, minSize: 6 }

const host = useTemplateRef<HTMLElement>('host')
let view: MergeView | null = null
let frame = 0
/** Until the view is back where it was, where it is says nothing. */
let restoring = false
/** The change that the last jump went to; -1 before the first. A new view starts over. */
let shownChange = -1

const extensionsFor = (path: string, label: string): Extension => [
  lineNumbers(),
  highlightSpecialChars(),
  drawSelection({ cursorBlinkRate: cursorBlinkRate(prefersReducedMotion()) }),
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  // Not editable, but reachable with the keyboard, which can then scroll and copy.
  EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': label, spellcheck: 'false' }),
  keymap.of([
    { key: 'Mod-a', run: selectAll },
    // Next and previous change, as in WebStorm; the bar has buttons for them too.
    { key: 'F7', run: () => go(1), preventDefault: true },
    { key: 'Shift-F7', run: () => go(-1), preventDefault: true },
  ]),
  // The two sides are narrow, and a line has to be readable as a whole.
  EditorView.lineWrapping,
  EditorState.tabSize.of(4),
  EditorState.phrases.of({ ...germanPhrases, '$ unchanged lines': t('git.diff.unchangedLines') }),
  syntaxOf(path),
  diffTheme,
  werkbankTheme,
]

const documentFor = (text: string | null): Text => Text.of((text ?? '').split('\n'))

function destroy(): void {
  cancelAnimationFrame(frame)
  view?.dom.removeEventListener('scroll', onScroll)
  view?.destroy()
  view = null
  shownChange = -1
}

function onScroll(): void {
  if (view && !restoring) emit('scrolled', view.dom.scrollTop)
}

/** The side that has the keyboard, if one has. */
function focusedSide(): Side | null {
  return (['a', 'b'] as const).find((side) => view?.[side].contentDOM === document.activeElement) ?? null
}

/**
 * Moves the cursor of the side that has the keyboard (the right one if none has) to the next or
 * previous change, scrolls there and says where it is. Around at the ends.
 */
function go(direction: 1 | -1): boolean {
  if (!view) return false
  const side = focusedSide() ?? 'b'
  const editor = view[side]
  const index = stepChange(shownChange, view.chunks.length, direction)
  const chunk = index === null ? undefined : view.chunks[index]
  if (index === null || !chunk) return false
  const from = side === 'a' ? chunk.fromA : chunk.fromB
  shownChange = index
  editor.dispatch({
    selection: { anchor: from },
    effects: EditorView.scrollIntoView(from, { y: 'center' }),
    userEvent: 'select.byChunk',
  })
  const change = describeChunk(view.chunks, index, view.a.state.doc, view.b.state.doc)
  const lines =
    change.from === change.to
      ? t('git.diff.lineOne', { line: change.from })
      : t('git.diff.lineRange', { from: change.from, to: change.to })
  emit(
    'announce',
    t(`git.diff.announce.${change.kind}`, { index: change.index, total: change.total, lines }),
  )
  return true
}

defineExpose({ go })

/**
 * Builds the view anew. Which unchanged stretches are folded away is only worked out when a
 * view is made, so new content gets a new one.
 */
function build(): void {
  // The language packs load on demand (IDE-186): the sides are drawn once theirs are there.
  const paths = [props.beforePath, props.afterPath]
  if (!paths.every(isSyntaxLoaded)) {
    Promise.all(paths.map(loadSyntax)).then(build, (cause: unknown) => console.error(cause))
    return
  }
  // The keyboard stays in the side where it is.
  const focused = focusedSide()
  destroy()
  if (!host.value) return
  const top = props.scrollTop
  let coarse = false
  view = new MergeView({
    parent: host.value,
    a: { doc: documentFor(props.before), extensions: extensionsFor(props.beforePath, props.beforeLabel) },
    b: { doc: documentFor(props.after), extensions: extensionsFor(props.afterPath, props.afterLabel) },
    // Where all of it is new or gone, marking parts of lines on top would only be noise.
    highlightChanges: props.before !== null && props.after !== null,
    collapseUnchanged: props.expanded ? undefined : collapse,
    diffConfig: { override: (a, b) => diffByLines(a, b, () => (coarse = true)) },
  })
  const built = view
  emit('coarse', coarse)
  emit(
    'collapsible',
    !props.expanded &&
      (['a', 'b'] as const).some((side) =>
        hasCollapsedStretch(built.chunks, side, built[side].state.doc, collapse.margin, collapse.minSize),
      ),
  )
  if (focused) built[focused].contentDOM.focus({ preventScroll: true })
  built.dom.addEventListener('scroll', onScroll, { passive: true })
  restoring = true
  // The two sides are lined up in the next frame; only then the height is right.
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      built.dom.scrollTop = top
      restoring = false
    })
  })
}

onMounted(build)
onBeforeUnmount(destroy)
watch(
  [
    () => props.before,
    () => props.after,
    () => props.beforePath,
    () => props.afterPath,
    () => props.beforeLabel,
    () => props.afterLabel,
    () => props.expanded,
  ],
  build,
  { flush: 'post' },
)
</script>

<template>
  <div
    ref="host"
    class="diff-editors"
    :class="{
      'diff-editors--no-before': before === null,
      'diff-editors--no-after': after === null,
    }"
  />
</template>

<style scoped>
.diff-editors {
  flex: 1;
  min-height: 0;
  background: var(--color-surface);
}

.diff-editors :deep(.cm-mergeView) {
  height: 100%;
}

/* So that the line between the sides reaches all the way down. */
.diff-editors :deep(.cm-mergeViewEditors) {
  min-height: 100%;
}

.diff-editors :deep(.cm-mergeViewEditor + .cm-mergeViewEditor) {
  border-left: 1px solid var(--color-line);
}

/* A side without a file has no line that could differ. */
.diff-editors--no-before :deep(.cm-merge-a .cm-changedLine),
.diff-editors--no-after :deep(.cm-merge-b .cm-changedLine) {
  background: none;
}

.diff-editors--no-before :deep(.cm-merge-a .cm-gutters),
.diff-editors--no-after :deep(.cm-merge-b .cm-gutters) {
  visibility: hidden;
}
</style>
