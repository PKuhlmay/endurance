<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { childPath } from '../../../../shared/files'
import type { Project } from '../../../../shared/projects'
import { maxQueryLength, type FileHits, type SearchHit } from '../../../../shared/search'
import { useSaidText } from '../../a11y/say-text'
import { t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'
import { useSearchStore } from '../../stores/search'
import ResultList from './ResultList.vue'

/** The search in the files of one project: it takes the place of the file tree. */
const props = defineProps<{
  project: Project
  /** Whether this project is in front, and the search in its left column. */
  active: boolean
}>()

const search = useSearchStore()
const editor = useEditorStore()
// Stays the same object for the life of this view.
const state = search.stateOf(props.project.id)
const field = useTemplateRef<HTMLInputElement>('field')
const results = useTemplateRef('results')

const total = computed(() =>
  (state?.files ?? []).reduce((sum, file) => sum + file.hits.length, 0),
)

const summary = computed(() => {
  if (state?.status === 'searching') return t('search.pane.searching')
  if (state?.status !== 'done') return ''
  if (total.value === 0) return t('search.pane.noHits')
  return t('search.pane.summary', { hits: total.value, count: state.files.length })
})

useSaidText(() => state?.error, 'assertive')

watch(
  () => state?.focusRequests,
  async () => {
    await nextTick()
    if (!props.active) return
    field.value?.focus()
    field.value?.select()
  },
)

function onInput(event: Event): void {
  if (event.target instanceof HTMLInputElement) search.setQuery(props.project.id, event.target.value)
}

function onFieldKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    void search.runSearch(props.project.id)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    results.value?.focusCurrent()
  }
}

function jump(file: FileHits, { line, column, length }: SearchHit): void {
  editor.showFile(props.project.id, childPath(props.project.root, file.path), {
    line,
    column,
    length,
  })
}
</script>

<template>
  <div class="panel-header">{{ t('search.pane.header') }}</div>
  <div v-if="state" class="search" role="search" :aria-label="t('search.pane.label')">
    <input
      ref="field"
      type="search"
      class="field"
      :aria-label="t('search.pane.field')"
      :placeholder="t('search.pane.field')"
      :value="state.query"
      :maxlength="maxQueryLength"
      autocomplete="off"
      spellcheck="false"
      @input="onInput"
      @keydown="onFieldKeydown"
    />
    <p class="summary" role="status">{{ summary }}</p>
    <p v-if="state.error" class="error" data-testid="search-error">{{ state.error }}</p>
    <ul v-if="state.notices.length > 0" class="notices" :aria-label="t('search.pane.notices')">
      <li v-for="notice in state.notices" :key="notice">{{ notice }}</li>
    </ul>
    <ResultList ref="results" :files="state.files" @open="jump" @leave="field?.focus()" />
  </div>
</template>

<style scoped>
.search {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.field {
  flex-shrink: 0;
  min-height: var(--control-height);
  margin: 0 var(--space-2);
  padding: 0 var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
}

.field:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -1px;
}

p {
  margin: 0;
}

.summary,
.error,
.notices {
  flex-shrink: 0;
  padding: var(--space-15) var(--space-3) 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.summary:empty {
  padding: 0;
}

.error {
  color: var(--color-error);
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.notices {
  color: var(--color-waiting);
}
</style>
