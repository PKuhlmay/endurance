<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { baseName, folderPart } from '../../../../shared/paths'
import type { FileHits, SearchHit } from '../../../../shared/search'
import { t } from '../../i18n'

/**
 * Lines found in files, grouped by file: the results of the project search, and the usages of
 * a name. Arrow keys move between the lines, a click or Enter opens one.
 *
 * Up to 2,000 hits, so only the files in sight are drawn, plus a little more above and below and
 * the one with the hit that Tab reaches (IDE-184, like `git/ChangeList.vue`). The heights are
 * fixed, so that the place of every file is known without drawing it.
 */
const props = defineProps<{ files: readonly FileHits[] }>()
const emit = defineEmits<{
  open: [file: FileHits, hit: SearchHit]
  /** Escape, or the up arrow at the first line: the focus goes back to what is above. */
  leave: []
}>()

/** Match the heights of `h3`, `.hit` and `.more`. */
const headerHeight = 26
const hitHeight = 22
const moreHeight = 24
/** Drawn above and below what is in sight, in pixels. */
const overscan = 300

const list = useTemplateRef<HTMLElement>('list')
const scrollTop = ref(0)
const viewHeight = ref(0)

/** Every file with its place in the list: where it starts, and the number of its first hit. */
const layout = computed(() => {
  let index = 0
  let top = 0
  return props.files.map((file) => {
    const height = headerHeight + file.hits.length * hitHeight + (file.truncated ? moreHeight : 0)
    const placed = { file, first: index, top, height }
    index += file.hits.length
    top += height
    return placed
  })
})
const total = computed(() => props.files.reduce((sum, file) => sum + file.hits.length, 0))
const contentHeight = computed(() => {
  const last = layout.value.at(-1)
  return last ? last.top + last.height : 0
})

/** The one hit that Tab reaches; the arrow keys move from there. */
const current = ref(0)
watch(
  () => props.files,
  () => {
    current.value = 0
    if (list.value) list.value.scrollTop = 0
    scrollTop.value = 0
  },
)

// The list may get shorter under the same `files`: the line that Tab reaches must still exist.
watch(total, (count) => (current.value = Math.min(current.value, Math.max(count - 1, 0))))

const groupOf = (hit: number): number =>
  layout.value.findLastIndex(({ first, file }) => first <= hit && hit < first + file.hits.length)

const parts = ({ preview, start, end }: SearchHit) => ({
  before: preview.slice(0, start),
  match: preview.slice(start, end),
  after: preview.slice(end),
})

const drawn = computed(() => {
  const from = scrollTop.value - overscan
  const to = scrollTop.value + viewHeight.value + overscan
  const kept = groupOf(current.value)
  return layout.value.flatMap(({ file, first, top, height }, position) => {
    if (position !== kept && (top + height < from || top > to)) return []
    return [
      {
        file,
        top,
        name: baseName(file.path),
        folder: folderPart(file.path),
        rows: file.hits.map((hit, offset) => ({ hit, index: first + offset, ...parts(hit) })),
      },
    ]
  })
})

let observer: ResizeObserver | undefined
onMounted(() => {
  const element = list.value
  if (!element) return
  observer = new ResizeObserver(() => {
    viewHeight.value = element.clientHeight
    scrollTop.value = element.scrollTop
  })
  observer.observe(element)
  viewHeight.value = element.clientHeight
})
onBeforeUnmount(() => observer?.disconnect())

function onScroll(): void {
  scrollTop.value = list.value?.scrollTop ?? 0
}

/** Brings the hit into sight, which draws it, and gives it the focus. */
async function focusHit(index: number): Promise<void> {
  const element = list.value
  const position = groupOf(index)
  const group = layout.value[position]
  if (!element || !group) return
  current.value = index
  const top = group.top + headerHeight + (index - group.first) * hitHeight
  // The file's own line above the first hit comes into sight with it.
  if (index === group.first) element.scrollTop = Math.min(element.scrollTop, group.top)
  if (top < element.scrollTop) element.scrollTop = top
  else if (top + hitHeight > element.scrollTop + element.clientHeight) {
    element.scrollTop = top + hitHeight - element.clientHeight
  }
  scrollTop.value = element.scrollTop
  await nextTick()
  element.querySelector<HTMLElement>(`[data-hit="${index}"]`)?.focus()
}

function onHitKeydown(event: KeyboardEvent, index: number): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Escape' || (event.key === 'ArrowUp' && index === 0)) emit('leave')
  else if (event.key === 'ArrowUp') void focusHit(index - 1)
  else if (event.key === 'ArrowDown') void focusHit(Math.min(index + 1, total.value - 1))
  else if (event.key === 'Home') void focusHit(0)
  else if (event.key === 'End') void focusHit(total.value - 1)
  else return
  event.preventDefault()
}

function open(file: FileHits, hit: SearchHit, index: number): void {
  current.value = index
  emit('open', file, hit)
}

defineExpose({
  /** Puts the focus on the line that Tab reaches. */
  focusCurrent: () => focusHit(current.value),
})
</script>

<template>
  <div ref="list" class="results" @scroll.passive="onScroll">
    <div class="space" :style="{ height: `${contentHeight}px` }">
      <section
        v-for="group in drawn"
        :key="group.file.path"
        :aria-label="group.file.path"
        :style="{ top: `${group.top}px` }"
      >
        <h3 :title="group.file.path">
          <span class="name">{{ group.name }}</span>
          <span class="folder">{{ group.folder }}</span>
          <span class="count">{{ group.rows.length }}{{ group.file.truncated ? '+' : '' }}</span>
        </h3>
        <ul>
          <li v-for="{ hit, index, before, match, after } in group.rows" :key="`${hit.line}:${hit.column}`">
            <button
              type="button"
              class="hit"
              :class="{ 'hit--current': index === current }"
              :tabindex="index === current ? 0 : -1"
              :data-hit="index"
              :aria-label="t('search.results.line', { line: String(hit.line), preview: hit.preview })"
              :title="hit.preview"
              @focus="current = index"
              @click="open(group.file, hit, index)"
              @keydown="onHitKeydown($event, index)"
            >
              <span class="line">{{ hit.line }}</span>
              <span class="preview"
                >{{ before }}<mark>{{ match }}</mark
                >{{ after }}</span
              >
            </button>
          </li>
        </ul>
        <p v-if="group.file.truncated" class="more">{{ t('search.results.more') }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
p {
  margin: 0;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.results {
  flex: 1;
  min-height: 0;
  margin-top: var(--space-15);
  overflow: auto;
}

/* The files are placed by their height, which the script knows (`headerHeight` and the like). */
.space {
  position: relative;
}

section {
  position: absolute;
  right: 0;
  left: 0;
}

h3 {
  display: flex;
  align-items: baseline;
  gap: var(--space-15);
  height: 26px;
  margin: 0;
  padding: var(--space-1) var(--space-3);
  font: inherit;
  white-space: nowrap;
}

.name {
  flex: none;
  max-width: 70%;
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
}

.folder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  text-overflow: ellipsis;
}

.count {
  flex: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.hit {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  height: 22px;
  padding: 0 var(--space-3);
  font-family: var(--font-code);
  font-size: var(--font-size-small);
  text-align: left;
}

.hit:hover {
  background: var(--color-hover);
}

.hit--current,
.hit--current:hover {
  background: var(--color-hover);
  box-shadow: var(--mark-chosen-bar);
}

.hit:focus-visible {
  background: var(--color-selection);
  outline-offset: var(--focus-offset-inset);
}

.line {
  flex: none;
  min-width: 3ch;
  color: var(--color-line-number);
  text-align: right;
}

.preview {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: pre;
}

/* Bold and underlined besides the background: the match must not depend on a color alone. */
mark {
  background: var(--color-waiting-surface);
  color: inherit;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.more {
  height: var(--row-height);
  padding: var(--space-05) var(--space-3) var(--space-15);
  color: var(--color-waiting);
  font-size: var(--font-size-small);
}
</style>
