<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { isAtOrBelowPath } from '../../../../shared/files'
import type { Project } from '../../../../shared/projects'
import { t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'
import { useFilesStore } from '../../stores/files'
import { useFoldAll } from '../../files/use-fold-all'
import FileTree from './FileTree.vue'
import FoldButtons from './FoldButtons.vue'

/** The "files" area of one project: the header and the file tree. */
const props = defineProps<{
  project: Project
  /** Whether this project is in front. */
  active: boolean
}>()

// Stays the same object for the life of this view.
const state = useFilesStore().stateOf(props.project.id)
const tree = useTemplateRef('tree')
const isReady = computed(() => state?.status === 'ready')

const fold = useFoldAll(props.project, state, () => props.active)

const editor = useEditorStore()
/** The file in front in the editor; none while a comparison is, or without a tab. */
const activeFile = computed((): string | null => {
  const path = editor.stateOf(props.project.id)?.activePath ?? null
  const { root } = props.project
  return path !== null && path !== root && isAtOrBelowPath(path, root) ? path : null
})
</script>

<template>
  <div class="panel-header">
    <span class="title">{{ t('files.pane.title') }}</span>
    <button
      type="button"
      class="action"
      :aria-label="t('files.pane.newFile')"
      :title="t('files.pane.newFile')"
      :disabled="!isReady"
      @click="tree?.create('file')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M13 3l6 6v3M13 3v6h6M18 15v6M15 18h6" />
      </svg>
    </button>
    <button
      type="button"
      class="action"
      :aria-label="t('files.pane.newFolder')"
      :title="t('files.pane.newFolder')"
      :disabled="!isReady"
      @click="tree?.create('folder')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 19H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l2 3h6a2 2 0 0 1 2 2v3M18 15v6M15 18h6" />
      </svg>
    </button>
    <button
      type="button"
      class="action"
      :aria-label="t('files.pane.reveal')"
      :title="t('files.pane.reveal')"
      :disabled="!isReady || activeFile === null"
      @click="activeFile && tree?.reveal(activeFile)"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="7" />
        <circle cx="12" cy="12" r="2" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
      </svg>
    </button>
    <FoldButtons
      :can-expand="fold.canExpand.value"
      :can-collapse="fold.canCollapse.value"
      @expand="fold.expandAll"
      @collapse="fold.collapseAll"
    />
  </div>
  <FileTree v-if="state" ref="tree" :project="project" :state="state" :active="active" />
  <p v-if="state?.notice" class="notice" role="status" data-testid="expand-notice">
    {{ state.notice }}
  </p>
  <p v-if="state?.error" class="error" role="alert">{{ state.error }}</p>
</template>

<style scoped>
.title {
  flex: 1;
}

.action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--control-height-s);
  height: var(--control-height-s);
  padding: 0;
  background: none;
  border: 0;
  border-radius: var(--radius);
  color: var(--color-text-muted);
  cursor: pointer;
}

.action:hover:enabled {
  background: var(--color-rail);
}

.action:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.action:disabled {
  opacity: 0.4;
  cursor: default;
}

svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.notice {
  flex-shrink: 0;
  margin: 0;
  padding: var(--space-15) var(--space-3);
  border-top: 1px solid var(--color-line);
  color: var(--color-text-muted);
}

.error {
  flex-shrink: 0;
  margin: 0;
  padding: var(--space-15) var(--space-3);
  border-top: 1px solid var(--color-line);
  color: var(--color-error);
}
</style>
