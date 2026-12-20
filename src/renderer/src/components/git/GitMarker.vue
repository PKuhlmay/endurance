<script setup lang="ts">
import { computed } from 'vue'
import { changeLetter, changeWord } from '../../git/change-text'
import { useGitMarkersStore } from '../../stores/git-markers'

/**
 * The M or N behind a row of the file tree, in the color of the file's name (the row colors the
 * name, see FileTree.vue). Files only: a folder gets nothing, as in the design. The letter has
 * a text for screen readers.
 */
const props = defineProps<{
  projectId: string
  path: string
  /** A folder row; it is never marked. */
  folder: boolean
}>()

const markers = useGitMarkersStore()
const change = computed(() =>
  props.folder ? undefined : markers.changeOf(props.projectId, props.path),
)
</script>

<template>
  <span
    v-if="change"
    class="git-letter"
    role="img"
    :data-git="change.kind"
    :aria-label="changeWord(change)"
    :title="changeWord(change)"
    >{{ changeLetter(change.kind) }}</span
  >
</template>

<style scoped>
.git-letter {
  flex: none;
  margin-left: auto;
  padding-left: var(--space-2);
  color: var(--color-git-modified);
  font-weight: 600;
}

.git-letter[data-git='added'] {
  color: var(--color-git-added);
}

.git-letter[data-git='deleted'],
.git-letter[data-git='conflicted'] {
  color: var(--color-error);
}
</style>
