<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { baseName, folderPart } from '../../../../shared/paths'
import type { FileHits, SearchHit } from '../../../../shared/search'
import { t } from '../../i18n'

/**
 * Lines found in files, grouped by file: the results of the project search, and the usages of
 * a name. Arrow keys move between the lines, a click or Enter opens one.
 */
const props = defineProps<{ files: readonly FileHits[] }>()
const emit = defineEmits<{
  open: [file: FileHits, hit: SearchHit]
  /** Escape, or the up arrow at the first line: the focus goes back to what is above. */
  leave: []
}>()

const list = useTemplateRef<HTMLElement>('list')

const groups = computed(() => {
  let index = 0
  return props.files.map((file) => {
    return {
      file,
      name: baseName(file.path),
      folder: folderPart(file.path),
      rows: file.hits.map((hit) => ({ hit, index: index++ })),
    }
  })
})
const total = computed(() => props.files.reduce((sum, file) => sum + file.hits.length, 0))

/** The one hit that Tab reaches; the arrow keys move from there. */
const current = ref(0)
watch(
  () => props.files,
  () => (current.value = 0),
)

const buttons = (): HTMLElement[] => [...(list.value?.querySelectorAll('button') ?? [])]

function focusHit(index: number): void {
  const button = buttons()[index]
  if (!button) return
  current.value = index
  button.focus()
}

function onHitKeydown(event: KeyboardEvent, index: number): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Escape' || (event.key === 'ArrowUp' && index === 0)) emit('leave')
  else if (event.key === 'ArrowUp') focusHit(index - 1)
  else if (event.key === 'ArrowDown') focusHit(index + 1)
  else if (event.key === 'Home') focusHit(0)
  else if (event.key === 'End') focusHit(total.value - 1)
  else return
  event.preventDefault()
}

function open(file: FileHits, hit: SearchHit, index: number): void {
  current.value = index
  emit('open', file, hit)
}

const parts = ({ preview, start, end }: SearchHit) => ({
  before: preview.slice(0, start),
  match: preview.slice(start, end),
  after: preview.slice(end),
})

defineExpose({
  /** Puts the focus on the line that Tab reaches. */
  focusCurrent: () => focusHit(current.value),
})
</script>

<template>
  <div ref="list" class="results">
    <section v-for="group in groups" :key="group.file.path" :aria-label="group.file.path">
      <h3 :title="group.file.path">
        <span class="name">{{ group.name }}</span>
        <span class="folder">{{ group.folder }}</span>
        <span class="count">{{ group.rows.length }}{{ group.file.truncated ? '+' : '' }}</span>
      </h3>
      <ul>
        <li v-for="{ hit, index } in group.rows" :key="`${hit.line}:${hit.column}`">
          <button
            type="button"
            class="hit"
            :class="{ 'hit--current': index === current }"
            :tabindex="index === current ? 0 : -1"
            :aria-label="t('search.results.line', { line: String(hit.line), preview: hit.preview })"
            :title="hit.preview"
            @focus="current = index"
            @click="open(group.file, hit, index)"
            @keydown="onHitKeydown($event, index)"
          >
            <span class="line">{{ hit.line }}</span>
            <span class="preview"
              >{{ parts(hit).before }}<mark>{{ parts(hit).match }}</mark
              >{{ parts(hit).after }}</span
            >
          </button>
        </li>
      </ul>
      <p v-if="group.file.truncated" class="more">{{ t('search.results.more') }}</p>
    </section>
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
  margin-top: 6px;
  overflow: auto;
}

h3 {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  padding: 4px 12px;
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
  gap: 8px;
  width: 100%;
  padding: 0 12px;
  background: none;
  border: 0;
  color: inherit;
  font-family: var(--font-code);
  font-size: var(--font-size-small);
  line-height: 22px;
  text-align: left;
  cursor: pointer;
}

.hit:hover {
  background: var(--color-rail);
}

.hit--current,
.hit--current:hover {
  background: var(--color-hover);
}

.hit:focus-visible {
  background: var(--color-selection);
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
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

mark {
  background: var(--color-waiting-surface);
  color: inherit;
}

.more {
  padding: 2px 12px 6px;
  color: var(--color-waiting);
  font-size: var(--font-size-small);
}
</style>
