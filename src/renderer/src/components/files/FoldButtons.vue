<script setup lang="ts">
/**
 * "Alle aufklappen" and "Alle zuklappen" for the head of a tree (IDE-87): the file tree and the
 * list of changes. A press does not take the focus from the row that has it, so that the tree can
 * move the focus on if the row goes.
 */
import { t } from '../../i18n'

defineProps<{
  canExpand: boolean
  canCollapse: boolean
}>()

defineEmits<{ expand: []; collapse: [] }>()
</script>

<template>
  <button
    type="button"
    class="icon-button"
    :aria-label="t('files.fold.expandAll')"
    :title="t('files.fold.expandAll')"
    :disabled="!canExpand"
    @mousedown.prevent
    @click="$emit('expand')"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 8l5-4 5 4M7 16l5 4 5-4M5 12h14" />
    </svg>
  </button>
  <button
    type="button"
    class="icon-button"
    :aria-label="t('files.fold.collapseAll')"
    :title="t('files.fold.collapseAll')"
    :disabled="!canCollapse"
    @mousedown.prevent
    @click="$emit('collapse')"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 4l5 4 5-4M7 20l5-4 5 4M5 12h14" />
    </svg>
  </button>
</template>
