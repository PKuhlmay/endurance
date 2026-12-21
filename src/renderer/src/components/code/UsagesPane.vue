<script setup lang="ts">
import { computed } from 'vue'
import { childPath } from '../../../../shared/files'
import type { Project } from '../../../../shared/projects'
import type { FileHits, SearchHit } from '../../../../shared/search'
import { t } from '../../i18n'
import { shortcutKeys } from '../../platform'
import { useCodeStore } from '../../stores/code'
import { useEditorStore } from '../../stores/editor'
import { focusArea } from '../layout/area-focus'
import ResultList from '../search/ResultList.vue'

/** Where a name is used (⌥F7): a list of the same kind as the project search, in the sidebar. */
const props = defineProps<{ project: Project }>()

const code = useCodeStore()
const editor = useEditorStore()
const usages = computed(() => code.stateOf(props.project.id)?.usages)

const summary = computed(() => {
  const state = usages.value
  if (!state || state.status === 'idle') return t('code.usages.idle', { shortcut: shortcutKeys('findUsages') })
  if (state.status === 'searching') return t('code.usages.searching')
  if (state.status !== 'done') return ''
  const symbol = state.symbol
  if (state.total === 0) {
    return symbol === '' ? t('code.usages.none') : t('code.usages.noneOf', { symbol })
  }
  const count = t('code.usages.count', { count: state.total })
  const files = t('code.usages.files', { count: state.files.length })
  return symbol === ''
    ? t('code.usages.summary', { count, files })
    : t('code.usages.summaryOf', { count, symbol, files })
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
  <div class="panel-header" role="heading" aria-level="2">{{ t('code.usages.title') }}</div>
  <div v-if="usages" class="usages" role="region" :aria-label="t('code.usages.title')">
    <p class="summary" role="status" data-testid="usages-summary">{{ summary }}</p>
    <p v-if="usages.error" class="error" role="alert">{{ usages.error }}</p>
    <p v-if="usages.notice" class="notice">{{ usages.notice }}</p>
    <ResultList :files="usages.files" @open="jump" @leave="focusArea('editor')" />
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
  padding: var(--space-15) var(--space-3) 0;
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
