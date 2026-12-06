<script setup lang="ts">
import { computed } from 'vue'
import { childPath } from '../../../../shared/files'
import type { Project } from '../../../../shared/projects'
import type { FileHits, SearchHit } from '../../../../shared/search'
import { useCodeStore } from '../../stores/code'
import { useEditorStore } from '../../stores/editor'
import ResultList from '../search/ResultList.vue'

/** Where a name is used (⌥F7): a list of the same kind as the project search, in the sidebar. */
const props = defineProps<{ project: Project }>()

const code = useCodeStore()
const editor = useEditorStore()
const usages = computed(() => code.stateOf(props.project.id)?.usages)

const summary = computed(() => {
  const state = usages.value
  if (!state || state.status === 'idle') return 'Mit ⌥F7 im Editor zeigt Endurance, wo ein Name verwendet wird.'
  if (state.status === 'searching') return 'Sucht …'
  if (state.status !== 'done') return ''
  const name = state.symbol === '' ? '' : ` von „${state.symbol}“`
  if (state.total === 0) return `Keine Verwendungen${name}.`
  const files = state.files.length
  const count = state.total === 1 ? '1 Verwendung' : `${state.total.toLocaleString('de-DE')} Verwendungen`
  return `${count}${name} in ${files} ${files === 1 ? 'Datei' : 'Dateien'}`
})

function jump(file: FileHits, { line, column, length }: SearchHit): void {
  editor.showFile(props.project.id, childPath(props.project.root, file.path), {
    line,
    column,
    length,
  })
}
</script>

<template>
  <div class="panel-header">Verwendungen</div>
  <div v-if="usages" class="usages" role="region" aria-label="Verwendungen">
    <p class="summary" role="status" data-testid="usages-summary">{{ summary }}</p>
    <p v-if="usages.error" class="error" role="alert">{{ usages.error }}</p>
    <p v-if="usages.notice" class="notice">{{ usages.notice }}</p>
    <ResultList :files="usages.files" @open="jump" />
  </div>
</template>

<style scoped>
.usages {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

p {
  margin: 0;
}

.summary,
.error,
.notice {
  flex-shrink: 0;
  padding: 6px 12px 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.error {
  color: var(--color-error);
}

.notice {
  color: var(--color-waiting);
}
</style>
