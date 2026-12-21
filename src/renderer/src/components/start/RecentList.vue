<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import type { RecentProject } from '../../../../shared/start'
import { formatOpenedAt } from './recent-list'
import { locale, t } from '../../i18n'
import { mainKey } from '../../platform'

/**
 * The recent projects that can be opened, as a list with several selectable entries: ⌘-click
 * or Space adds and removes one, a plain click selects only that one.
 */
const props = defineProps<{
  projects: readonly RecentProject[]
  branches: Readonly<Record<string, string>>
  /** What the times are relative to. */
  now: number
}>()
const selected = defineModel<ReadonlySet<string>>('selected', { required: true })
const emit = defineEmits<{
  /** Double click or Return: open these. */
  open: [roots: string[]]
}>()

const list = useTemplateRef<HTMLElement>('list')
const focusedRoot = ref<string | null>(null)
/** The one entry in the tab order. */
const tabStop = computed(
  () =>
    props.projects.find((each) => each.root === focusedRoot.value)?.root ?? props.projects[0]?.root,
)

function focusAt(index: number): void {
  const options = list.value?.querySelectorAll<HTMLElement>('[role="option"]')
  options?.[Math.min(Math.max(index, 0), options.length - 1)]?.focus()
}

function toggle(root: string): void {
  const next = new Set(selected.value)
  if (!next.delete(root)) next.add(root)
  selected.value = next
}

function onClick(event: MouseEvent, root: string): void {
  if (mainKey(event)) toggle(root)
  else selected.value = new Set([root])
}

function onDoubleClick(event: MouseEvent, root: string): void {
  if (!mainKey(event)) emit('open', [root])
}

function onKeydown(event: KeyboardEvent, index: number, root: string): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const targets: Partial<Record<string, number>> = {
    ArrowUp: index - 1,
    ArrowDown: index + 1,
    Home: 0,
    End: props.projects.length - 1,
  }
  const target = targets[event.key]
  if (target !== undefined) focusAt(target)
  else if (event.key === ' ') toggle(root)
  // Return opens the selection if the focused entry is part of it, otherwise just that one.
  else if (event.key === 'Enter') emit('open', selected.value.has(root) ? [] : [root])
  else return
  event.preventDefault()
}

const avatarColors = 5
function avatarColor(name: string): string {
  const sum = [...name].reduce((total, char) => total + (char.codePointAt(0) ?? 0), 0)
  return `var(--color-avatar-${(sum % avatarColors) + 1})`
}
/** ".dotfiles" is a "D", not a dot. */
const initial = (name: string): string =>
  ([...name.replace(/^\.+/, '')][0] ?? '.').toLocaleUpperCase(locale.value)

const meta = (project: RecentProject): string =>
  [props.branches[project.root], formatOpenedAt(project.openedAt, props.now)]
    .filter(Boolean)
    .join(' · ')

defineExpose({ focusFirst: () => focusAt(0) })
</script>

<template>
  <div
    ref="list"
    class="recent-list"
    role="listbox"
    :aria-label="t('start.recent.list')"
    aria-multiselectable="true"
  >
    <div
      v-for="(project, index) in projects"
      :key="project.root"
      class="recent-row"
      role="option"
      :aria-selected="selected.has(project.root)"
      :tabindex="project.root === tabStop ? 0 : -1"
      :title="project.root"
      @click="onClick($event, project.root)"
      @dblclick="onDoubleClick($event, project.root)"
      @focus="focusedRoot = project.root"
      @keydown="onKeydown($event, index, project.root)"
    >
      <span
        class="avatar"
        aria-hidden="true"
        :style="{ background: avatarColor(project.name) }"
      >
        {{ initial(project.name) }}
      </span>
      <span class="what">
        <span class="name" data-testid="recent-name">{{ project.name }}</span>
        <span class="path">{{ project.displayPath }}</span>
      </span>
      <span class="meta" data-testid="recent-meta" :title="meta(project)">{{ meta(project) }}</span>
    </div>
  </div>
</template>

<style scoped>
.recent-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-05);
}

.recent-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: var(--space-3) var(--space-3);
  border-radius: 8px;
  color: var(--color-text-muted);
  cursor: pointer;
  user-select: none;
}

.recent-row:hover {
  background: var(--color-hover);
}

.recent-row[aria-selected='true'] {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
  color: var(--color-text-secondary);
}

.recent-row:focus-visible {
  outline-offset: var(--focus-offset-inset);
}

.avatar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  color: var(--color-on-accent);
  font-weight: 600;
}

.what {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.name,
.path,
.meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.name {
  color: var(--color-text);
  font-weight: 600;
}

.path {
  font-family: var(--font-code);
  font-size: var(--font-size-code);
}

.meta {
  flex: 0 1 auto;
  max-width: 40%;
  font-size: var(--font-size-ui);
}
</style>
