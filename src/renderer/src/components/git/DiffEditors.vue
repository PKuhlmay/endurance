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
import { diffTheme } from '../../git/diff-theme'
import { germanPhrases } from '../../editor/german'
import { t } from '../../i18n'
import { languageOf } from '../../editor/languages'
import { werkbankTheme } from '../../editor/theme'

/** The two versions of a file side by side, only for reading. */
const props = defineProps<{
  /** Null if there is no file on that side. */
  before: string | null
  after: string | null
  /** Their paths, for the languages. */
  beforePath: string
  afterPath: string
  /** Where to be scrolled to. */
  scrollTop: number
}>()
const emit = defineEmits<{
  scrolled: [top: number]
  /** Whether the places that differ are too many to be marked one by one. */
  coarse: [coarse: boolean]
}>()

const host = useTemplateRef<HTMLElement>('host')
let view: MergeView | null = null
let frame = 0
/** Until the view is back where it was, where it is says nothing. */
let restoring = false

const extensionsFor = (path: string, label: string): Extension => [
  lineNumbers(),
  highlightSpecialChars(),
  drawSelection(),
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  // Not editable, but reachable with the keyboard, which can then scroll and copy.
  EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': label, spellcheck: 'false' }),
  keymap.of([{ key: 'Mod-a', run: selectAll }]),
  // The two sides are narrow, and a line has to be readable as a whole.
  EditorView.lineWrapping,
  EditorState.tabSize.of(4),
  EditorState.phrases.of({ ...germanPhrases, '$ unchanged lines': t('git.diff.unchangedLines') }),
  languageOf(path).extension(),
  diffTheme,
  werkbankTheme,
]

const documentFor = (text: string | null): Text => Text.of((text ?? '').split('\n'))

function destroy(): void {
  cancelAnimationFrame(frame)
  view?.dom.removeEventListener('scroll', onScroll)
  view?.destroy()
  view = null
}

function onScroll(): void {
  if (view && !restoring) emit('scrolled', view.dom.scrollTop)
}

/**
 * Builds the view anew. Which unchanged stretches are folded away is only worked out when a
 * view is made, so new content gets a new one.
 */
function build(): void {
  // The keyboard stays in the side where it is.
  const focused = (['a', 'b'] as const).find(
    (side) => view?.[side].contentDOM === document.activeElement,
  )
  destroy()
  if (!host.value) return
  const top = props.scrollTop
  let coarse = false
  view = new MergeView({
    parent: host.value,
    a: { doc: documentFor(props.before), extensions: extensionsFor(props.beforePath, t('git.diff.before')) },
    b: { doc: documentFor(props.after), extensions: extensionsFor(props.afterPath, t('git.diff.after')) },
    // Where all of it is new or gone, marking parts of lines on top would only be noise.
    highlightChanges: props.before !== null && props.after !== null,
    collapseUnchanged: { margin: 3, minSize: 6 },
    diffConfig: { override: (a, b) => diffByLines(a, b, () => (coarse = true)) },
  })
  emit('coarse', coarse)
  const built = view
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
watch(() => [props.before, props.after, props.beforePath, props.afterPath], build, {
  flush: 'post',
})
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
