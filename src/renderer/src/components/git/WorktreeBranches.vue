<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import type { BranchListing } from '../../../../shared/git-branches'
import type { Worktree } from '../../../../shared/git-worktrees'
import { entriesOf, filterBranches, type BranchEntry } from '../../git/branch-list'
import { nameOf } from '../../git/change-text'
import { t } from '../../i18n'

/**
 * The branches below the worktrees: a search field and the list of what it finds. Picking one is
 * the window's business; the arrow keys between the stops (`data-nav`) are its as well.
 */
const props = defineProps<{
  /** Null until the first read. */
  listing: BranchListing | null
  /** The worktrees, to say where a branch is checked out. */
  worktrees: readonly Worktree[]
}>()
const emit = defineEmits<{ pick: [entry: BranchEntry] }>()

const search = useTemplateRef<HTMLInputElement>('search')
const query = ref('')
const focusedBranchId = ref<string | null>(null)

const entries = computed(() => (props.listing?.ok ? entriesOf(props.listing) : []))
const matches = computed(() => filterBranches(entries.value, query.value))

const message = computed(() => {
  if (props.listing === null) return t('git.branch.loading')
  if (!props.listing.ok || matches.value.shown.length > 0) return null
  return query.value.trim() === '' ? t('git.branch.none') : t('git.branch.noMatch')
})
const more = computed(() => {
  const { shown: some, total } = matches.value
  return total > some.length ? t('git.branch.more', { shown: some.length, total }) : null
})

/** Where a branch is checked out, if it is in another worktree: by the name the list uses. */
function elsewhereText(folder: string): string {
  const found = props.worktrees.find((worktree) => worktree.folder === folder)
  if (found?.isMain) return t('git.worktree.inMain')
  return t('git.worktree.inCopy', { name: found?.name ?? nameOf(folder) })
}

function hintOf(entry: BranchEntry): string | null {
  if (entry.current) return t('git.branch.checkedOut')
  if (entry.elsewhere !== null) return elsewhereText(entry.elsewhere)
  return entry.choice.kind === 'remote' ? t('git.branch.serverOnly') : null
}

/** Every stop of the window, in the order of the page: the field and the branches among them. */
const stops = (): HTMLElement[] => [
  ...(search.value?.closest('[data-stops]')?.querySelectorAll<HTMLElement>('[data-nav]') ?? []),
]

/**
 * In the search field: arrows go on into the list, Enter takes the first branch it shows. Only
 * these keys are kept from the window; Escape goes on to it, to give up a new branch or to close.
 */
function onSearchKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  const all = stops()
  const at = search.value ? all.indexOf(search.value) : -1
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    all[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    const entry = matches.value.shown[0]
    if (entry) emit('pick', entry)
  }
}

function onBranchEnter(event: KeyboardEvent, entry: BranchEntry): void {
  if (event.isComposing) return
  event.preventDefault()
  emit('pick', entry)
}
</script>

<template>
  <div class="branches-head">
    <h3 id="branches-heading">{{ t('git.worktree.branches') }}</h3>
    <label class="search field field--compact">
      <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
        <circle cx="11" cy="11" r="6.5" />
        <path d="m20 20-4.2-4.2" />
      </svg>
      <input
        ref="search"
        v-model="query"
        type="text"
        data-nav
        :aria-label="t('git.branch.search')"
        :placeholder="t('git.branch.search')"
        autocomplete="off"
        spellcheck="false"
        @keydown="onSearchKeydown"
      />
    </label>
  </div>
  <ul class="branches" role="listbox" aria-labelledby="branches-heading" data-testid="branch-list">
    <li
      v-for="entry in matches.shown"
      :key="entry.id"
      class="branch"
      :class="{
        'branch--current': entry.current,
        'branch--unavailable': entry.elsewhere !== null,
      }"
      role="option"
      :tabindex="entry.id === (focusedBranchId ?? matches.shown[0]?.id) ? 0 : -1"
      data-nav
      :data-branch="entry.id"
      :aria-selected="focusedBranchId === entry.id"
      :aria-disabled="entry.elsewhere !== null ? true : undefined"
      :aria-current="entry.current ? true : undefined"
      :title="entry.elsewhere ?? undefined"
      @focus="focusedBranchId = entry.id"
      @click="emit('pick', entry)"
      @keydown.enter="onBranchEnter($event, entry)"
    >
      <span class="branch-name">{{ entry.label }}</span>
      <span class="hint">{{ hintOf(entry) }}</span>
    </li>
  </ul>
  <div role="status">
    <p v-if="message" class="note">{{ message }}</p>
  </div>
  <p v-if="more" class="note small">{{ more }}</p>
</template>

<style scoped>
h3 {
  margin: 0;
  padding: var(--space-1) 14px var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-weight: 600;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.branches-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: var(--space-3) 14px 0 0;
}

/* Gives way to the heading when the window is narrow. */
.search {
  display: flex;
  flex: 0 1 220px;
  align-items: center;
  gap: var(--space-15);
  min-width: 120px;
  color: var(--color-text-muted);
}

.search svg {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.search input {
  flex: 1;
  min-width: 0;
  background: none;
  border: 0;
  color: var(--color-text);
  font: inherit;
}

.search input::placeholder {
  color: var(--color-text-muted);
}

.search input:focus-visible {
  outline: none;
}

.search:focus-within {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset-inset);
}

.branches {
  padding-bottom: var(--space-15);
}

.branch {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--row-height-roomy);
  padding: 0 14px;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

/* Not on the current branch, which has its own fill, nor on one that cannot be picked. */
.branch:hover:not(.branch--current, .branch--unavailable) {
  background: var(--color-hover);
}

.branch:focus-visible {
  outline-offset: var(--focus-offset-inset);
}

.branch--current {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
}

.branch--unavailable {
  color: var(--color-text-muted);
  cursor: default;
}

.branch-name {
  min-width: 0;
  overflow: hidden;
  font-family: var(--font-code);
  font-size: var(--font-size-small);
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

.branch--current .hint {
  color: var(--color-text-secondary);
}

.note {
  margin: 0;
  padding: var(--space-15) 14px var(--space-2);
  color: var(--color-text-muted);
}

.small {
  font-size: var(--font-size-small);
}
</style>
