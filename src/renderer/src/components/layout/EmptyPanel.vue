<script setup lang="ts">
/** Stands in for an area that nothing fills yet. */
defineProps<{
  /** Heading of the area. Without one, only the hint is shown. */
  title?: string
  hint: string
  /** The header as a bar with its own background, optionally in the lower height. */
  header?: 'bar' | 'compact-bar'
}>()
</script>

<template>
  <div
    v-if="title || header"
    class="panel-header"
    :class="{
      'panel-header--bar': header,
      'panel-header--compact': header === 'compact-bar',
    }"
  >
    <span class="panel-header__title">{{ title }}</span>
  </div>
  <p class="hint">{{ hint }}</p>
  <slot />
</template>

<style scoped>
.hint {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  color: var(--color-text-muted);
}
</style>
