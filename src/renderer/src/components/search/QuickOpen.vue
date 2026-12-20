<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { baseName, childPath, folderPart } from '../../../../shared/paths'
import type { Project } from '../../../../shared/projects'
import { maxQueryLength } from '../../../../shared/search'
import { announceHits } from '../../a11y/hits'
import { useSaidText } from '../../a11y/say-text'
import { isCloseOf, isModalOpen, isOutside } from '../../modal'
import { t } from '../../i18n'
import { rankFiles } from '../../search/fuzzy'
import { useEditorStore } from '../../stores/editor'
import { useProjectsStore } from '../../stores/projects'
import { useSearchStore } from '../../stores/search'
import { mainKey, otherKey, shortcutAria, shortcutKeys } from '../../platform'

/**
 * Quick open: the search field in the title bar and ⌘P, over the file names of the project in
 * front.
 */
const maxShown = 50

const projects = useProjectsStore()
const search = useSearchStore()
const editor = useEditorStore()

/** The project that is searched while the dialog is open. */
const searched = ref<Project | null>(null)
const query = ref('')
/** The path that the arrow keys or the mouse chose; null stands for the first one. */
const chosen = ref<string | null>(null)
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const options = useTemplateRef<HTMLElement>('options')

const list = computed(() =>
  searched.value ? search.stateOf(searched.value.id)?.list : undefined,
)
const ranked = computed(() => rankFiles(list.value?.candidates ?? [], query.value, maxShown))
const results = computed(() =>
  ranked.value.paths.map((path) => ({ path, name: baseName(path), folder: folderPart(path) })),
)
// By path, so that a fresh list does not change what Return opens.
const current = computed(() => Math.max(ranked.value.paths.indexOf(chosen.value ?? ''), 0))
const optionId = (index: number): string => `quick-open-option-${index}`

const message = computed(() => {
  if (!list.value || list.value.status === 'failed') return null
  if (results.value.length > 0) return null
  if (list.value.status === 'loading') return t('search.quickOpen.loading')
  return query.value.trim() === '' ? t('search.quickOpen.noFiles') : t('search.quickOpen.noMatch')
})
// What a screen reader hears of the list: how many files match, once typing pauses (IDE-172).
watch(
  () => [query.value.trim(), ranked.value.total, list.value?.status] as const,
  ([text, total, status]) => announceHits(text === '' || status === 'loading' ? null : total),
)
onBeforeUnmount(() => announceHits(null))
useSaidText(() => list.value?.error, 'assertive')
const notices = computed(() => {
  const found: string[] = []
  const { total, paths } = ranked.value
  if (total > paths.length) {
    found.push(t('search.quickOpen.shown', { shown: paths.length, total }))
  }
  if (list.value?.truncated) found.push(list.value.truncated)
  if (list.value?.incomplete) found.push(t('search.quickOpen.incomplete'))
  return found
})

async function open(): Promise<void> {
  const project = projects.active
  if (!project || isModalOpen()) return
  searched.value = project
  query.value = ''
  chosen.value = null
  void search.loadFiles(project.id)
  await nextTick()
  if (dialog.value && !dialog.value.open) dialog.value.showModal()
}

function close(): void {
  const project = searched.value
  if (!project) return
  // Gives the focus back to where it was, which removing the dialog would not do.
  dialog.value?.close()
  search.stopListing(project.id)
  searched.value = null
}

/**
 * A press on the backdrop has the dialog as its target, and so has one on its border. Only a
 * press outside of the dialog's rectangle is a click outside.
 */
function onMouseDown(event: MouseEvent): void {
  const element = dialog.value
  if (!element || event.target !== element) return
  if (isOutside(element.getBoundingClientRect(), event.clientX, event.clientY)) close()
}

// Escape and ⌘P in quick succession: the event of the dialog just closed must not end the new one.
function onClose(event: Event): void {
  if (isCloseOf(event.target, dialog.value)) close()
}

function openFile(path: string): void {
  const project = searched.value
  if (!project) return
  close()
  editor.showFile(project.id, childPath(project.root, path))
}

async function move(index: number): Promise<void> {
  const path = ranked.value.paths[index]
  if (path === undefined) return
  chosen.value = path
  await nextTick()
  options.value?.querySelector(`#${optionId(index)}`)?.scrollIntoView({ block: 'nearest' })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  const count = results.value.length
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    void move((current.value + step + count) % count)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const path = ranked.value.paths[current.value]
    if (path !== undefined) openFile(path)
  }
}

watch(query, () => {
  chosen.value = null
  if (options.value) options.value.scrollTop = 0
})
// Something else brought another project to the front: the list is not its list.
watch(() => projects.activeId, close)

function onShortcut(event: KeyboardEvent): void {
  if (!mainKey(event) || otherKey(event) || event.altKey || event.shiftKey) return
  if (event.key.toLowerCase() !== 'p') return
  event.preventDefault()
  void open()
}
onMounted(() => window.addEventListener('keydown', onShortcut))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onShortcut)
  close()
})
</script>

<template>
  <button
    type="button"
    class="trigger"
    :title="t('search.quickOpen.title', { shortcut: shortcutKeys('quickOpen') })"
    aria-haspopup="dialog"
    :aria-keyshortcuts="shortcutAria('quickOpen')"
    @click="open"
  >
    <span class="trigger-text">{{ t('search.quickOpen.label') }}</span>
    <span class="keys" aria-hidden="true">{{ shortcutKeys('quickOpen') }}</span>
  </button>
  <Teleport to="body">
    <dialog
      v-if="searched"
      ref="dialog"
      class="quick-open"
      :aria-label="t('search.quickOpen.label')"
      @cancel.prevent="close"
      @close="onClose"
      @mousedown="onMouseDown"
    >
      <div class="panel">
        <input
          v-model="query"
          type="text"
          class="field"
          role="combobox"
          :aria-label="t('search.quickOpen.field')"
          aria-autocomplete="list"
          aria-controls="quick-open-options"
          :aria-expanded="results.length > 0"
          :aria-activedescendant="results.length > 0 ? optionId(current) : undefined"
          :placeholder="t('search.quickOpen.placeholder', { project: searched.name })"
          :maxlength="maxQueryLength"
          autocomplete="off"
          spellcheck="false"
          autofocus
          @keydown="onKeydown"
        />
        <ul
          id="quick-open-options"
          ref="options"
          class="options"
          role="listbox"
          :aria-label="t('search.quickOpen.options')"
        >
          <li
            v-for="(result, index) in results"
            :id="optionId(index)"
            :key="result.path"
            class="option"
            :class="{ 'option--current': index === current }"
            role="option"
            :aria-selected="index === current"
            :title="result.path"
            @mousedown.prevent
            @mousemove="chosen = result.path"
            @click="openFile(result.path)"
          >
            <span class="name">{{ result.name }}</span>
            <span class="folder">{{ result.folder }}</span>
          </li>
        </ul>
        <p v-if="list?.error" class="message message--error" data-testid="quick-open-error">
          {{ list.error }}
        </p>
        <!-- Always there, only its text comes: the hits are said by `announceHits` (IDE-172). -->
        <p v-else role="status" class="message" :hidden="!message" data-testid="quick-open-message">
          {{ message }}
        </p>
        <p v-for="notice in notices" :key="notice" class="notice">{{ notice }}</p>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.trigger {
  display: flex;
  flex: 0 1 300px;
  align-items: center;
  align-self: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 140px;
  min-height: var(--control-height);
  padding: 0 10px;
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
  color: var(--color-text-muted);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.keys {
  font-family: var(--font-code);
  font-size: var(--font-size-small);
}

.trigger:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

/* Near the top, where the field was clicked, and as high as what it holds. */
.quick-open {
  width: 600px;
  max-width: calc(100vw - var(--dialog-inset-x));
  max-height: calc(100vh - var(--dialog-inset-y));
  margin: 48px auto auto;
  padding: 0;
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  box-shadow: var(--shadow-popup);
  color: var(--color-text);
  -webkit-app-region: no-drag;
}

.quick-open::backdrop {
  background: var(--color-scrim-soft);
}

.panel {
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - var(--dialog-inset-y));
}

.field {
  flex-shrink: 0;
  margin: var(--space-2);
  padding: 0 10px;
  min-height: var(--control-height-l);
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

.options {
  max-height: 392px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  user-select: none;
}

.option {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  min-height: var(--row-height-roomy);
  padding: 0 18px;
  white-space: nowrap;
  cursor: pointer;
}

.option--current {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
}

.name {
  flex: none;
  max-width: 70%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.folder {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  text-overflow: ellipsis;
}

.message,
.notice {
  flex-shrink: 0;
  margin: 0;
  padding: var(--space-15) 18px 10px;
  color: var(--color-text-muted);
}

.message--error {
  color: var(--color-error);
}

.notice {
  padding-top: var(--space-15);
  padding-bottom: var(--space-15);
  border-top: 1px solid var(--color-line);
  font-size: var(--font-size-small);
}
</style>
