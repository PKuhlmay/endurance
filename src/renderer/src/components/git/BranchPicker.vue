<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { announce } from '../../a11y/announcer'
import { entriesOf, filterBranches } from '../../git/branch-list'
import { nameOf } from '../../git/change-text'
import { show, t } from '../../i18n'
import { useBranchSwitch } from '../../git/use-branch-switch'
import { isCloseOf, isOutside } from '../../modal'
import { useGitBranchesStore } from '../../stores/git-branches'
import { useProjectsStore } from '../../stores/projects'
import type { BranchListing } from '../../../../shared/git-branches'
import BranchQuestion from './BranchQuestion.vue'

/**
 * The branches of one project, to switch to one or to start a new one. It is a modal dialog
 * above the status bar. Switching with unsaved text or uncommitted changes asks first, with
 * "Abbrechen" as the answer that has the focus; then git decides, and what it says is shown.
 */
const props = defineProps<{
  project: Project
  /** Where the dialog starts, from the left edge of the window. */
  anchor: number
}>()
const emit = defineEmits<{ close: [] }>()

const dialogWidth = 420

const branches = useGitBranchesStore()
const projects = useProjectsStore()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const filter = useTemplateRef<HTMLInputElement>('filter')
const created = useTemplateRef<HTMLInputElement>('created')
const question = useTemplateRef<InstanceType<typeof BranchQuestion>>('question')
const optionList = useTemplateRef<HTMLElement>('optionList')

const listing = ref<BranchListing | null>(null)
const query = ref('')
/** The entry that the arrow keys or the mouse chose; null stands for the first one. */
const chosenId = ref<string | null>(null)
const newName = ref('')

const entries = computed(() => (listing.value?.ok ? entriesOf(listing.value) : []))
const matches = computed(() => filterBranches(entries.value, query.value))
const current = computed(() =>
  Math.max(
    matches.value.shown.findIndex((entry) => entry.id === chosenId.value),
    0,
  ),
)
/** The element id of a row: the branch's own id holds characters that an id selector cannot. */
const optionId = (index: number): string => `branch-option-${index}`
const activeId = computed(() =>
  matches.value.shown[current.value] ? optionId(current.value) : undefined,
)
const currentBranch = computed(() => (listing.value?.ok ? listing.value.current : null))

const message = computed(() => {
  if (listing.value === null) return t('git.branch.loading')
  if (!listing.value.ok || matches.value.shown.length > 0) return null
  return query.value.trim() === '' ? t('git.branch.none') : t('git.branch.noMatch')
})
const more = computed(() => {
  const { shown, total } = matches.value
  return total > shown.length ? t('git.branch.more', { shown: shown.length, total }) : null
})

const startText = computed(() =>
  currentBranch.value === null
    ? t('git.branch.startsAtCommit')
    : t('git.branch.startsAtBranch', { branch: currentBranch.value }),
)

function focusFilter(): void {
  void nextTick(() => filter.value?.focus())
}

const { failure, busy, pending, pick, confirm, dismissQuestion, create } = useBranchSwitch(
  () => props.project.id,
  {
    done: close,
    refresh: () => void load(),
    current: close,
    backToList: focusFilter,
    backToNewName: () => void nextTick(() => created.value?.focus()),
    asking: () => question.value?.focusAbort(),
  },
)

async function load(): Promise<void> {
  listing.value = await branches.list(props.project.id)
  if (!listing.value.ok) failure.value = listing.value.detail
}

let closed = false
function close(): void {
  if (closed) return
  closed = true
  // Gives the focus back to where it was, which removing the dialog would not do.
  dialog.value?.close()
  emit('close')
}

// Chromium reports a closed dialog a moment later.
function onClose(event: Event): void {
  if (isCloseOf(event.target, dialog.value)) close()
}

// Escape answers the question with "Abbrechen", or ends the dialog. Nothing while git works.
function onCancel(): void {
  if (busy.value) return
  if (pending.value) dismissQuestion()
  else close()
}

// A press on the backdrop has the dialog as its target, and so has one on its border: only a
// press outside of its rectangle is a click outside.
function onMouseDown(event: MouseEvent): void {
  const element = dialog.value
  if (event.target !== element || !element) return
  if (isOutside(element.getBoundingClientRect(), event.clientX, event.clientY)) onCancel()
}

function createBranch(): Promise<void> {
  if (busy.value) return Promise.resolve()
  const taken = (name: string): boolean =>
    listing.value?.ok === true && listing.value.local.some((branch) => branch.name === name)
  return create(newName.value.trim(), taken)
}

async function move(index: number): Promise<void> {
  const entry = matches.value.shown[index]
  if (!entry) return
  chosenId.value = entry.id
  await nextTick()
  optionList.value?.querySelector(`#${optionId(index)}`)?.scrollIntoView({ block: 'nearest' })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  const count = matches.value.shown.length
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (count === 0) return
    const step = event.key === 'ArrowDown' ? 1 : -1
    void move((current.value + step + count) % count)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const entry = matches.value.shown[current.value]
    if (entry) void pick(entry)
  }
}

watch(query, () => {
  chosenId.value = null
  if (optionList.value) optionList.value.scrollTop = 0
})

// How many branches match, said once typing has paused, not with every key (IDE-172).
const hitDelay = 600
let hitTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => [query.value, matches.value.total] as const,
  ([text, total]) => {
    clearTimeout(hitTimer)
    if (text.trim() === '' || total === 0) return
    hitTimer = setTimeout(() => announce(t('git.branch.hits', { count: total })), hitDelay)
  },
)
onBeforeUnmount(() => clearTimeout(hitTimer))
// Something else brought another project to the front: this is not its list.
watch(() => projects.activeId, (id) => {
  if (id !== props.project.id) close()
})

const left = computed(() => Math.max(8, Math.min(props.anchor, window.innerWidth - dialogWidth - 16)))

onMounted(() => {
  dialog.value?.showModal()
  void load()
})
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog
    ref="dialog"
    class="branch-picker"
    data-testid="branch-picker"
    :aria-label="t('git.branch.dialog')"
    :style="{ left: `${left}px`, width: `${dialogWidth}px` }"
    @cancel.prevent="onCancel"
    @close="onClose"
    @mousedown="onMouseDown"
  >
    <BranchQuestion
      v-if="pending"
      ref="question"
      :entry="pending.entry"
      :warning="pending.warning"
      :root="project.root"
      @abort="dismissQuestion"
      @confirm="confirm"
    />

    <div v-show="!pending" class="panel">
      <input
        ref="filter"
        v-model="query"
        type="text"
        class="field"
        role="combobox"
        :aria-label="t('git.branch.search')"
        aria-autocomplete="list"
        aria-controls="branch-options"
        :aria-expanded="matches.shown.length > 0"
        :aria-activedescendant="activeId"
        :placeholder="t('git.branch.search')"
        :readonly="busy"
        :aria-busy="busy"
        autocomplete="off"
        spellcheck="false"
        autofocus
        @keydown="onKeydown"
      />
      <ul id="branch-options" ref="optionList" class="options" role="listbox" :aria-label="t('git.branch.list')">
        <li
          v-for="(entry, index) in matches.shown"
          :id="optionId(index)"
          :key="entry.id"
          class="option"
          :class="{
            'option--current': index === current,
            'option--unavailable': entry.current || entry.elsewhere !== null,
          }"
          role="option"
          :aria-selected="index === current"
          :aria-disabled="entry.elsewhere !== null ? true : undefined"
          :aria-current="entry.current ? true : undefined"
          :title="entry.elsewhere ?? undefined"
          @mousedown.prevent
          @mousemove="chosenId = entry.id"
          @click="pick(entry)"
        >
          <span class="name">{{ entry.label }}</span>
          <span v-if="entry.current" class="hint">{{ t('git.branch.checkedOut') }}</span>
          <span v-else-if="entry.elsewhere !== null" class="hint">
            {{ t('git.branch.checkedOutIn', { folder: nameOf(entry.elsewhere) }) }}
          </span>
          <span v-else-if="entry.choice.kind === 'remote'" class="hint">{{
            t('git.branch.createsLocal')
          }}</span>
        </li>
      </ul>
      <!-- The live regions are always there: their text comes and goes (IDE-172). -->
      <div role="status">
        <p v-if="message" class="message">{{ message }}</p>
      </div>
      <p v-if="more" class="notice">{{ more }}</p>

      <form class="create" @submit.prevent="createBranch">
        <label for="branch-new-name">{{ t('git.branch.new') }}</label>
        <div class="create-row">
          <input
            id="branch-new-name"
            ref="created"
            v-model="newName"
            type="text"
            class="field"
            :placeholder="t('git.branch.newName')"
            :readonly="busy"
            autocomplete="off"
            spellcheck="false"
          />
          <!-- `aria-disabled`: a button that is inactive keeps the focus (IDE-171). -->
          <button
            type="submit"
            :aria-disabled="busy || newName.trim() === '' ? true : undefined"
          >{{
            t('git.branch.create')
          }}</button>
        </div>
        <p class="start">{{ startText }}</p>
      </form>

      <div role="status">
        <p v-if="busy" class="message">{{ t('git.branch.working') }}</p>
      </div>
      <div role="alert">
        <p v-if="failure" class="failure" data-testid="branch-failure">{{ show(failure) }}</p>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
/* Above the status bar, where the branch name is. */
.branch-picker {
  position: fixed;
  top: auto;
  bottom: calc(var(--statusbar-height) + 6px);
  max-width: calc(100vw - var(--dialog-inset-x));
  max-height: calc(100vh - var(--dialog-inset-y));
  margin: 0;
  padding: 0;
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  box-shadow: var(--shadow-popup);
  color: var(--color-text);
  -webkit-app-region: no-drag;
}

.branch-picker::backdrop {
  background: var(--color-scrim-soft);
}

.panel {
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - var(--dialog-inset-y));
}

.field {
  flex: 1;
  min-width: 0;
  min-height: 30px;
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
}

.panel > .field {
  flex: none;
  margin: var(--space-2);
}

.field:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -1px;
}

.options {
  max-height: 280px;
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
  padding: 0 var(--space-4);
  white-space: nowrap;
  cursor: pointer;
}

.option--current {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
}

.option--unavailable {
  color: var(--color-text-muted);
}

.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* A long hint (the name of a copy) is cut short; the branch name stays readable. */
.hint {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 50%;
  margin-left: auto;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  text-overflow: ellipsis;
}

.message,
.notice {
  flex: none;
  margin: 0;
  padding: var(--space-15) var(--space-4) var(--space-2);
  color: var(--color-text-muted);
}

.notice {
  border-top: 1px solid var(--color-line);
  font-size: var(--font-size-small);
}

.create {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-15);
  padding: 10px var(--space-2) var(--space-2);
  border-top: 1px solid var(--color-line);
}

.create label {
  padding: 0 var(--space-2);
  font-weight: 600;
}

.create-row {
  display: flex;
  gap: var(--space-2);
}

.start {
  margin: 0;
  padding: 0 var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

/* git's own words: kept as they are, with their line breaks. */
.failure {
  flex: 0 1 auto;
  max-height: 140px;
  margin: 0;
  padding: var(--space-2) var(--space-4) var(--space-3);
  overflow: auto;
  border-top: 1px solid var(--color-line);
  color: var(--color-error);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  user-select: text;
}

button {
  min-height: 30px;
  padding: 0 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  white-space: nowrap;
  color: inherit;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

button[aria-disabled='true'] {
  color: var(--color-text-muted);
  cursor: default;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
