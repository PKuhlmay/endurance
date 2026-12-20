<script lang="ts">
import type { FileBuffer } from '../../stores/editor'

/** Where the preview of a file was scrolled to, kept while the user looks at the text. */
const scrolledTo = new WeakMap<FileBuffer, number>()
</script>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { baseName } from '../../../../shared/paths'
import { anchorPrefix, renderMarkdown } from '../../editor/markdown'
import { t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'

/**
 * The rendered view of a Markdown file (IDE-89): the text of the buffer, also unsaved, as it
 * stands now. Read only. It renders again when the text changes, for instance when another
 * program writes the file, and stays where it was scrolled to.
 */
const props = defineProps<{
  buffer: FileBuffer
  /** The root folder of the project, which links and images stay inside of. */
  projectRoot: string
}>()
const editor = useEditorStore()
const area = useTemplateRef<HTMLElement>('area')
const content = useTemplateRef<HTMLElement>('content')

/** What the main process gave for an image: the same bytes give the same URL again. */
const pictures = new Map<string, { version: string; url: string }>()

const name = (): string => baseName(props.buffer.path)

/** Puts the image into its place, or the text of the image if there is nothing to show. */
function place(image: HTMLImageElement, url: string | null): void {
  if (url !== null) {
    if (image.getAttribute('src') !== url) image.src = url
    return
  }
  const text = document.createElement('span')
  text.className = 'image-alt'
  text.textContent = image.alt
  image.replaceWith(text)
}

/** The images of the project, which only the main process can read. */
function loadPictures(target: HTMLElement): void {
  const asked = new Map<string, Promise<void>>()
  for (const image of target.querySelectorAll<HTMLImageElement>('img[data-local-src]')) {
    const path = image.dataset.localSrc ?? ''
    // What was shown last time appears at once, so that the page does not jump while the
    // main process reads the file again.
    const known = pictures.get(path)
    if (known) place(image, known.url)
    const request =
      asked.get(path) ??
      editor.readPicture(props.buffer.projectId, path).then((file) => {
        if (file) pictures.set(path, file)
        else pictures.delete(path)
      })
    asked.set(path, request)
    void request.then(() => {
      // The preview may have rendered again, or be gone, meanwhile.
      if (image.isConnected) place(image, pictures.get(path)?.url ?? null)
    })
  }
}

function render(): void {
  const target = content.value
  const scroller = area.value
  if (!target || !scroller) return
  const top = scroller.scrollTop
  const text = editor.stateOfBuffer(props.buffer)?.doc.toString() ?? ''
  target.replaceChildren(
    renderMarkdown(text, { projectRoot: props.projectRoot, filePath: props.buffer.path }),
  )
  scroller.scrollTop = top
  loadPictures(target)
}

/** A short wait, so that a file that is written in several steps renders once. */
let timer: ReturnType<typeof setTimeout> | undefined
function renderSoon(): void {
  clearTimeout(timer)
  timer = setTimeout(render, 80)
}
watch(() => [props.buffer.revision, props.buffer.path], renderSoon)

onMounted(() => {
  render()
  if (area.value) area.value.scrollTop = scrolledTo.get(props.buffer) ?? 0
})
onBeforeUnmount(() => clearTimeout(timer))

function onScroll(): void {
  if (area.value) scrolledTo.set(props.buffer, area.value.scrollTop)
}

/** An anchor of the document: the ids that it brought carry a prefix (see markdown.ts). */
function scrollToAnchor(id: string): void {
  const wanted = `${anchorPrefix}${id}`
  for (const element of content.value?.querySelectorAll('[id]') ?? []) {
    if (element.id === wanted) {
      element.scrollIntoView({ block: 'start' })
      return
    }
  }
}

/**
 * Every click on a link ends here and never reaches the window, which must not navigate: a
 * web address opens in the browser, a file of the project in the editor, an anchor scrolls.
 */
function onClick(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest('a') : null
  if (!link) return
  event.preventDefault()
  const target = link.dataset.target ?? ''
  if (link.dataset.link === 'external') void editor.openExternal(target)
  else if (link.dataset.link === 'file') editor.showFile(props.buffer.projectId, target)
  else if (link.dataset.link === 'anchor') scrollToAnchor(target)
}
</script>

<template>
  <div
    ref="area"
    class="preview"
    role="document"
    tabindex="0"
    :aria-label="t('editor.markdown.preview', { name: name() })"
    data-testid="markdown-preview"
    @click="onClick"
    @auxclick.prevent
    @scroll.passive="onScroll"
  >
    <article ref="content" class="markdown" />
  </div>
</template>

<style scoped>
.preview {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  background: var(--color-surface);
  color: var(--color-text);
  font-family: var(--font-ui);
  font-size: var(--font-size-heading);
  line-height: 1.65;
  user-select: text;
}

.preview:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

/* A limited line length, in the middle. */
.markdown {
  box-sizing: border-box;
  max-width: 820px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-8) 64px;
  /* Not `anywhere`: that one also lowers the minimum width of table cells (IDE-158). */
  overflow-wrap: break-word;
}

/* What the document brings is not made by this component, so the rules reach into it. */
.markdown > :deep(:first-child) {
  margin-top: 0;
}

.markdown :deep([data-align='left']) {
  text-align: left;
}

.markdown :deep([data-align='center']) {
  text-align: center;
}

.markdown :deep([data-align='right']) {
  text-align: right;
}

.markdown :deep(h1),
.markdown :deep(h2),
.markdown :deep(h3),
.markdown :deep(h4),
.markdown :deep(h5),
.markdown :deep(h6) {
  margin: 1.6em 0 0.6em;
  font-weight: 600;
  line-height: 1.3;
}

.markdown :deep(h1) {
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--color-line);
  font-size: 2em;
}

.markdown :deep(h2) {
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--color-line);
  font-size: 1.5em;
}

.markdown :deep(h3) {
  font-size: 1.25em;
}

.markdown :deep(h4),
.markdown :deep(h5),
.markdown :deep(h6) {
  font-size: 1em;
}

.markdown :deep(h6) {
  color: var(--color-text-muted);
}

.markdown :deep(p),
.markdown :deep(ul),
.markdown :deep(ol),
.markdown :deep(blockquote),
.markdown :deep(pre),
.markdown :deep(table) {
  margin: 0 0 1em;
}

.markdown :deep(ul),
.markdown :deep(ol) {
  padding-left: 1.8em;
}

.markdown :deep(li + li) {
  margin-top: 0.25em;
}

/* A loose list wraps its items in paragraphs: they keep the rhythm of a tight one, more or less. */
.markdown :deep(li > p) {
  margin: 0 0 0.5em;
}

.markdown :deep(li > p:last-child) {
  margin-bottom: 0;
}

.markdown :deep(li > ul),
.markdown :deep(li > ol) {
  margin: 0.25em 0 0;
}

.markdown :deep(li.task-list-item) {
  list-style: none;
}

.markdown :deep(li.task-list-item > input) {
  margin: 0 0.5em 0 -1.4em;
  vertical-align: baseline;
}

.markdown :deep(a) {
  color: var(--color-accent);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.markdown :deep(a:not([href])) {
  color: inherit;
  text-decoration: none;
  cursor: text;
}

.markdown :deep(blockquote) {
  padding: 0 1em;
  border-left: 4px solid var(--color-line-strong);
  color: var(--color-text-muted);
}

.markdown :deep(hr) {
  height: 0;
  margin: 1.5em 0;
  border: 0;
  border-top: 1px solid var(--color-line);
}

.markdown :deep(code),
.markdown :deep(pre) {
  font-family: var(--font-code);
}

.markdown :deep(code) {
  padding: 0.15em 0.35em;
  background: var(--color-ground);
  border-radius: var(--radius-small);
  font-size: 0.875em;
}

/* The same size as inline code (14px at the size of the text). */
.markdown :deep(pre) {
  padding: var(--space-3) var(--space-4);
  overflow: auto;
  background: var(--color-ground);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  font-size: 0.875em;
  line-height: 1.5;
}

.markdown :deep(mark) {
  padding: 0.05em 0.2em;
  background: var(--color-waiting-surface);
  border-radius: var(--radius-small);
  color: var(--color-text);
}

.markdown :deep(kbd) {
  padding: 0.1em 0.4em;
  background: var(--color-ground);
  border: 1px solid var(--color-line-strong);
  border-bottom-width: 2px;
  border-radius: var(--radius-small);
  color: var(--color-text);
  font-family: var(--font-code);
  font-size: 0.875em;
}

.markdown :deep(details) {
  margin: 0 0 1em;
}

.markdown :deep(summary) {
  cursor: pointer;
  font-weight: 600;
}

.markdown :deep(summary:focus-visible) {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.markdown :deep(pre code) {
  padding: 0;
  background: none;
  font-size: inherit;
}

/* The YAML head: there, but quieter than the text. */
.markdown :deep(pre.front-matter) {
  color: var(--color-text-muted);
}

.markdown :deep(table) {
  display: block;
  max-width: 100%;
  overflow: auto;
  border-collapse: collapse;
}

.markdown :deep(th),
.markdown :deep(td) {
  padding: var(--space-15) var(--space-3);
  border: 1px solid var(--color-line);
  /* A cell does not break inside of a word: a wide table scrolls instead (IDE-158). */
  overflow-wrap: normal;
}

.markdown :deep(th) {
  background: var(--color-ground);
  font-weight: 600;
}

/* Headers stand like the cells below them unless the column says otherwise. */
.markdown :deep(th:not([data-align])) {
  text-align: left;
}

/* A smaller picture keeps its proportions when width and height are given as attributes. */
.markdown :deep(img) {
  max-width: 100%;
  height: auto;
}

.markdown :deep(.image-alt) {
  color: var(--color-text-muted);
  font-style: italic;
}
</style>
