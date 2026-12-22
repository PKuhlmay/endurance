<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  useTemplateRef,
  watch,
} from 'vue'
import type { Project } from '../../../../shared/projects'
import { useSaidText } from '../../a11y/say-text'
import { imageTypeOf } from '../../../../shared/images'
import { baseName as nameOf, breadcrumbs } from '../../../../shared/paths'
import { renderedViewOf } from '../../editor/rendered-view'
import { t } from '../../i18n'
import { isModalOpen } from '../../modal'
import { useEditorStore } from '../../stores/editor'
import { useFilesStore } from '../../stores/files'
import { useGitDiffStore } from '../../stores/git-diff'
import CodeNotice from '../code/CodeNotice.vue'
import { canOpenInBrowser } from '../files/path-menu'
import DiffView from '../git/DiffView.vue'
import EmptyPanel from '../layout/EmptyPanel.vue'
import { emptyEditorKeys } from './empty-keys'
import BrowserButton from './BrowserButton.vue'
import CodeView from './CodeView.vue'
import FilesNotice from '../files/FilesNotice.vue'
import FileNotice from './FileNotice.vue'
import FileTabs from './FileTabs.vue'
import { editorPanelId } from './tab-names'
import ImageView from './ImageView.vue'
import { refusalMessageOf } from './messages'
import SvgView from './SvgView.vue'
import ViewSwitch from './ViewSwitch.vue'
import { mainKey, otherKey } from '../../platform'

// markdown-it and DOMPurify load when the first rendered Markdown file is shown (IDE-186).
const MarkdownPreview = defineAsyncComponent(() => import('./MarkdownPreview.vue'))

/** The "editor" area of one project: file tabs, breadcrumb and the editor. */
const props = defineProps<{
  project: Project
  /** Whether this project is in front. */
  active: boolean
}>()

const editor = useEditorStore()
const diffs = useGitDiffStore()
const files = useFilesStore()
const codeView = useTemplateRef('codeView')

const activePath = computed(() => editor.stateOf(props.project.id)?.activePath ?? null)
/** Whether a comparison is in front. Then no file is. */
const comparing = computed(() => diffs.frontOf(props.project.id) !== undefined)
const buffer = computed(() =>
  activePath.value === null ? undefined : editor.bufferOf(props.project.id, activePath.value),
)
/** The rendered view that the file in front has besides its text, if any (ViewSwitch.vue). */
const switchable = computed(() =>
  buffer.value?.status === 'ready' ? renderedViewOf(buffer.value.path) : null,
)
const rendered = computed(() => switchable.value !== null && buffer.value?.rendered === true)
// Why a file is not shown, said through the announcer: the line comes with its text (IDE-172).
useSaidText(() =>
  buffer.value?.status === 'refused' && buffer.value.refusal
    ? refusalMessageOf(buffer.value.path, buffer.value.refusal)
    : null,
)

function chooseView(showRendered: boolean): void {
  if (activePath.value !== null) editor.setRendered(props.project.id, activePath.value, showRendered)
}
/** Opens the saved file in the default browser (IDE-96); the text of the tab is not saved. */
function openInBrowser(): void {
  if (activePath.value !== null) {
    void files.openInBrowser(props.project.id, activePath.value, 'editor')
  }
}
watch(
  activePath,
  (path) => {
    if (path !== null) editor.ensureBuffer(props.project.id, path)
  },
  { immediate: true },
)

/** The way from the project's folder to the file. */
const breadcrumb = computed(() => {
  const path = activePath.value
  return path === null ? '' : breadcrumbs(props.project.root, path).join(' › ')
})

async function focusEditor(): Promise<void> {
  await nextTick()
  codeView.value?.focus()
}

// Quick open and the search send the user into the editor.
watch(
  () => editor.focusRequestsOf(props.project.id),
  () => void focusEditor(),
)

// ⌘S saves the file in front, wherever the focus is, unless a dialog lies over it.
function onKeydown(event: KeyboardEvent): void {
  if (!props.active || editor.prompt || isModalOpen() || activePath.value === null) return
  if (!mainKey(event) || otherKey(event) || event.altKey || event.shiftKey) return
  if (event.key.toLowerCase() !== 's') return
  event.preventDefault()
  void editor.save(props.project.id, activePath.value)
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <template v-if="activePath !== null || comparing">
    <FileTabs :project="project" @chosen="focusEditor" />
    <template v-if="activePath !== null">
      <div class="header">
        <div class="breadcrumb" data-testid="breadcrumb" :title="activePath">
          <span class="breadcrumb-path">{{ breadcrumb }}</span>
        </div>
        <ViewSwitch
          v-if="switchable && buffer"
          :label="switchable.label"
          :rendered="buffer.rendered"
          @choose="chooseView"
        />
        <BrowserButton v-if="canOpenInBrowser(activePath)" @open="openInBrowser" />
      </div>
      <FileNotice v-if="buffer" :buffer="buffer" />
      <FilesNotice :project="project" origin="editor" />
      <CodeNotice :project="project" />
      <div
        :id="editorPanelId(project.id)"
        class="content"
        role="tabpanel"
        :aria-label="nameOf(activePath)"
      >
        <CodeView ref="codeView" :buffer="buffer" :active="active" :covered="rendered" />
        <ImageView
          v-if="buffer?.status === 'image' && buffer.image"
          :key="buffer.path"
          :file="nameOf(buffer.path)"
          :url="buffer.image.url"
          :bytes="buffer.image.bytes"
          :format="imageTypeOf(buffer.path)?.label ?? ''"
        />
        <MarkdownPreview
          v-else-if="buffer && rendered && switchable?.kind === 'markdown'"
          :key="buffer.path"
          :buffer="buffer"
          :project-root="project.root"
        />
        <SvgView v-else-if="buffer && rendered" :key="buffer.path" :buffer="buffer" />
        <p
          v-else-if="buffer?.status === 'refused' && buffer.refusal"
          class="message"
          data-testid="editor-refused"
        >
          {{ refusalMessageOf(buffer.path, buffer.refusal) }}
        </p>
        <!-- Also a picture whose data is not there yet: no branch above takes it. -->
        <p
          v-else-if="!buffer || buffer.status === 'loading' || buffer.status === 'image'"
          class="message"
        >
          {{ t('editor.pane.loading') }}
        </p>
      </div>
    </template>
    <!-- With a comparison in front, a note of the tabs (a copied path, IDE-195) stands above it. -->
    <FilesNotice v-else :project="project" origin="editor" />
    <!-- A comparison is shown in the same place as a file: the panel of the tabs. -->
    <DiffView :id="editorPanelId(project.id)" role="tabpanel" :project="project" />
  </template>
  <EmptyPanel v-else header="bar" :hint="t('editor.pane.noFile')">
    <!-- The way to a file, with the keys of this platform from the list of shortcuts (IDE-196). -->
    <dl class="keys" data-testid="empty-editor-keys">
      <template v-for="each in emptyEditorKeys()" :key="each.id">
        <dt>{{ each.label }}</dt>
        <dd>
          <kbd>{{ each.keys }}</kbd>
        </dd>
      </template>
    </dl>
  </EmptyPanel>
</template>

<style scoped>
/* The empty editor: what to press to get a file, in two columns. */
.keys {
  display: grid;
  grid-template-columns: max-content max-content;
  gap: var(--space-1) var(--space-4);
  margin: 0;
  padding: 0 var(--space-3);
  color: var(--color-text-muted);
}

.keys dd {
  margin: 0;
}

.keys kbd {
  color: var(--color-text-secondary);
  font-family: var(--font-code);
}

/* The way to the file, and at the right the switch between its text and a rendered view. */
.header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-3);
  padding-right: var(--space-4);
}

.breadcrumb {
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 0;
  height: var(--breadcrumb-height);
  padding: 0 var(--space-4);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

/* A flex container cannot cut its text off with an ellipsis, so the text is a box of its own. */
.breadcrumb-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The message lies over the empty editor, in the same cell. */
.content {
  display: grid;
  flex: 1;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  min-height: 0;
}

.content > * {
  grid-area: 1 / 1;
}

.message {
  z-index: var(--z-raised);
  align-self: start;
  margin: 0;
  padding: var(--space-3) var(--space-4);
  color: var(--color-text-muted);
}
</style>
