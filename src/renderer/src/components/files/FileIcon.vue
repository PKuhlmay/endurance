<script setup lang="ts">
import { computed } from 'vue'
import { FOLDER_COLOR, iconForFile } from './fileIcons'

/** The icon in front of a name in the file tree: a folder, or a badge for the type of a file. */
const props = defineProps<{
  kind: 'file' | 'folder' | 'unavailable'
  name: string
  /** Only for folders. */
  expanded?: boolean
  /** The state of a changed file in the Git changes: tints the badge, deleted ones are dimmed. */
  tone?: 'modified' | 'added' | 'deleted' | 'renamed' | 'conflicted'
}>()

const icon = computed(() => iconForFile(props.name))
const long = computed(() => icon.value.label.length > 1)
</script>

<template>
  <svg
    class="file-icon"
    :class="tone ? ['toned', `tone--${tone}`] : undefined"
    viewBox="0 0 16 16"
    aria-hidden="true"
    data-file-icon
  >
    <template v-if="kind === 'folder'">
      <path
        v-if="expanded"
        d="M1.5 4.5a1 1 0 0 1 1-1h3.2l1.3 1.5h6.5a1 1 0 0 1 1 1V6H4.2a1 1 0 0 0-.96.72L1.5 12.5z M3.6 7h11.2a.7.7 0 0 1 .67.9l-1.4 4.8a1 1 0 0 1-.96.72H1.9z"
        :style="{ fill: FOLDER_COLOR }"
        fill-rule="evenodd"
      />
      <path
        v-else
        d="M1.5 4a1 1 0 0 1 1-1h3.2l1.3 1.5h6.5a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"
        :style="{ fill: FOLDER_COLOR }"
      />
    </template>
    <template v-else-if="kind === 'unavailable'">
      <path class="page" d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3" />
    </template>
    <template v-else-if="icon.label === ''">
      <path class="page" d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3" />
    </template>
    <template v-else>
      <rect class="badge" x="1.5" y="1.5" width="13" height="13" rx="3" :style="{ '--badge': icon.color }" />
      <text
        x="8"
        y="11.2"
        text-anchor="middle"
        :font-size="long ? 6 : 8"
        font-weight="700"
        class="letter"
      >
        {{ icon.label }}
      </text>
    </template>
  </svg>
</template>

<style scoped>
.file-icon {
  flex: none;
  align-self: center;
  width: 16px;
  height: 16px;
  margin-right: var(--space-15);
}

.badge {
  fill: var(--badge);
}

.page {
  fill: none;
  stroke: var(--color-text-muted);
  stroke-width: 1.2;
  stroke-linejoin: round;
}

/* Changed files: the badge takes the colour of its state instead of that of its type. */
.tone--modified,
.tone--renamed {
  --tone: var(--color-git-modified);
}

.tone--added {
  --tone: var(--color-git-added);
}

.tone--deleted,
.tone--conflicted {
  --tone: var(--color-error);
}

.toned .badge {
  fill: var(--tone);
}

.toned .page {
  stroke: var(--tone);
}

/* A deleted file is no longer there: greyed out like its struck-through name. */
.tone--deleted {
  opacity: 0.55;
}

.letter {
  fill: var(--color-file-badge-text);
  font-family: var(--font-ui);
}
</style>
