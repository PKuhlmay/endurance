<script setup lang="ts">
import { computed, useId } from 'vue'
import { projectIndicatorText, type ProjectIndicator } from '../../claude/status-summary'
import { cellText, type SizeCell } from '../../git/size-text'
import { t } from '../../i18n'
import { changesText, type WorktreeActionState, type WorktreeRow } from '../../git/worktree-list'
import { fileManagerName } from '../../platform'

/**
 * One row of the list of worktrees in the window "Zweige und Kopien": a worktree, or several
 * strangers in one folder taken together. Its stops for the keyboard are the row itself and the
 * button of a group.
 */
const props = defineProps<{
  row: WorktreeRow
  /** The row that the click or the focus chose. */
  selected: boolean
  /** Whether it is the one stop of the list in the tab order. */
  tabStop: boolean
  /** What the Claude sessions do in the worktree; for a worktree row only. */
  indicator: ProjectIndicator | null
  /** The changed files per folder: undefined while they are being counted. */
  changes: Readonly<Record<string, number | null | undefined>>
  /** The disk space of the row. */
  size: SizeCell
  /** The length of its bar, from 0 to 1, against the biggest row. */
  fraction: number
  /** What can be done with the worktree; null for a row of several. */
  actions: WorktreeActionState | null
}>()
const emit = defineEmits<{
  select: []
  toggle: []
  open: []
  reveal: []
  remove: []
  /** The context menu was asked for, at this point. */
  menu: [x: number, y: number]
}>()

const reasonId = useId()
const removeBlocked = computed(() =>
  props.actions?.remove.kind === 'blocked' ? props.actions.remove.reason : null,
)

function onContextMenu(event: MouseEvent): void {
  if (!props.actions) return
  event.preventDefault()
  emit('select')
  emit('menu', event.clientX, event.clientY)
}

function onKeydown(event: KeyboardEvent): void {
  const row = event.currentTarget
  if (!props.actions || event.target !== row || !(row instanceof HTMLElement)) return
  if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
    event.preventDefault()
    const box = row.getBoundingClientRect()
    emit('menu', box.left + 24, box.top + box.height / 2)
  }
}

const worktree = computed(() => (props.row.kind === 'worktree' ? props.row.worktree : null))

const name = computed(() => {
  const each = worktree.value
  if (!each) return props.row.kind === 'group' ? props.row.label : ''
  if (each.isMain) return each.here ? t('git.worktree.projectFolder') : t('git.worktree.mainFolder')
  return each.name
})

const isStranger = computed(() => {
  const each = worktree.value
  return each !== null && !each.isMain && each.copy === null
})

/** How many of the grouped strangers are locked. */
const lockedMembers = computed(() =>
  props.row.kind === 'group' ? props.row.members.filter((member) => member.locked).length : 0,
)
const groupLocked = computed(() => {
  if (props.row.kind !== 'group' || lockedMembers.value === 0) return null
  return lockedMembers.value === props.row.members.length
    ? t('git.worktree.locked')
    : t('git.worktree.lockedCount', { count: lockedMembers.value })
})

const changed = computed(() => {
  const each = worktree.value
  return each === null || each.missing ? null : changesText(props.changes[each.folder])
})

const subline = computed(() => {
  if (props.row.kind === 'group') return t('git.worktree.foreignGroup', { where: props.row.where })
  const each = props.row.worktree
  return [each.displayPath, isStranger.value ? t('git.worktree.foreign') : null, changed.value]
    .filter((part) => part !== null)
    .join(' · ')
})
</script>

<template>
  <li
    class="row"
    :class="{ 'row--selected': selected, 'row--nested': row.kind === 'worktree' && row.nested }"
    :data-testid="row.kind === 'group' ? 'worktree-group' : 'worktree-row'"
    :data-folder="worktree?.folder"
    :aria-current="selected ? 'true' : undefined"
    :tabindex="tabStop ? 0 : -1"
    data-nav
    @focus="emit('select')"
    @click="emit('select')"
    @contextmenu="onContextMenu"
    @keydown="onKeydown"
  >
    <div class="main">
      <div class="line">
        <span class="name">{{ name }}</span>
        <template v-if="worktree">
          <code class="branch">{{ worktree.branch ?? t('git.worktree.noBranch') }}</code>
          <span v-if="worktree.here" class="chip chip--here">{{ t('git.worktree.here') }}</span>
          <span v-if="indicator" class="chip" :class="`chip--${indicator}`">
            {{ projectIndicatorText[indicator] }}
          </span>
          <span v-if="worktree.locked" class="chip chip--muted">{{ t('git.worktree.locked') }}</span>
          <span v-if="worktree.missing" class="chip chip--muted">{{
            t('git.worktree.folderMissing')
          }}</span>
        </template>
        <template v-else-if="row.kind === 'group'">
          <span v-if="groupLocked" class="chip chip--muted">{{ groupLocked }}</span>
          <button type="button" class="link" :aria-expanded="row.expanded" @click.stop="emit('toggle')">
            {{ row.expanded ? t('git.worktree.collapse') : t('git.worktree.expand') }}
          </button>
        </template>
      </div>
      <div class="path" :title="worktree?.folder">{{ subline }}</div>
      <div v-if="selected && actions" class="actions" role="group" :aria-label="t('git.worktree.actions')">
        <button
          v-if="actions.open"
          type="button"
          data-testid="worktree-open"
          @click.stop="emit('open')"
        >
          {{ t('git.worktree.openAsProject') }}
        </button>
        <button
          v-if="actions.reveal"
          type="button"
          data-testid="worktree-reveal"
          @click.stop="emit('reveal')"
        >
          {{ t('git.worktree.reveal', { fileManager: fileManagerName() }) }}
        </button>
        <button
          v-if="actions.remove.kind !== 'none'"
          type="button"
          class="danger"
          data-testid="worktree-remove"
          :aria-disabled="removeBlocked !== null ? true : undefined"
          :aria-describedby="removeBlocked !== null ? reasonId : undefined"
          @click.stop="removeBlocked === null && emit('remove')"
        >
          {{ t('git.worktree.remove') }}
        </button>
      </div>
      <!-- Why "Entfernen" does nothing, as text: a tooltip is not for the keyboard (IDE-173). -->
      <p v-if="selected && actions && removeBlocked" :id="reasonId" class="reason" data-testid="worktree-remove-reason">
        {{ removeBlocked }}
      </p>
    </div>
    <div class="space">
      <span class="amount" :class="{ 'amount--none': size.kind !== 'size' }" data-testid="worktree-size">
        {{ cellText(size)
        }}<span v-if="size.kind === 'size' && size.without > 0" class="visually-hidden">
          {{ t('git.worktree.unmeasured', { count: size.without }) }}</span
        >
      </span>
      <span class="bar" aria-hidden="true">
        <span
          class="fill"
          :class="{ 'fill--foreign': isStranger || row.kind === 'group' }"
          :style="{ width: `${Math.round(fraction * 100)}%` }"
        />
      </span>
    </div>
  </li>
</template>

<style scoped>
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) 14px;
  border-bottom: 1px solid var(--color-line);
  cursor: default;
}

.reason {
  margin: 4px 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.row--nested {
  padding-left: 30px;
}

.row--selected {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
}

.row:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-05);
  min-width: 0;
}

.line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-05) var(--space-2);
  white-space: nowrap;
}

.name {
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
}

code,
.path {
  font-family: var(--font-code);
  font-size: var(--font-size-small);
}

.branch {
  min-width: 0;
  padding: 0 var(--space-15);
  overflow: hidden;
  background: var(--color-ground);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-small);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
}

.row--selected .branch {
  background: var(--color-surface);
}

.path {
  overflow: hidden;
  color: var(--color-text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.space {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--space-1);
  min-width: 110px;
}

.amount {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  white-space: nowrap;
}

.amount--none {
  color: var(--color-text-muted);
  font-weight: 400;
}

.bar {
  width: 100%;
  height: 4px;
  overflow: hidden;
  background: var(--color-line);
  border-radius: 2px;
}

.fill {
  display: block;
  height: 100%;
  background: var(--color-accent);
  border-radius: 2px;
}

.fill--foreign {
  background: var(--color-size-foreign);
}

.chip {
  flex: none;
  padding: 0 var(--space-2);
  border-radius: var(--radius-large);
  font-size: var(--font-size-small);
}

.chip--here {
  background: var(--color-selection);
  color: var(--color-accent);
}

.chip--working {
  background: var(--color-working-surface);
  color: var(--color-working);
}

.chip--waiting {
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

.chip--muted {
  background: var(--color-rail);
  color: var(--color-text-secondary);
}

.link {
  padding: 0;
  background: none;
  border: 0;
  color: var(--color-accent);
  font: inherit;
  font-size: var(--font-size-small);
  font-weight: 500;
  cursor: pointer;
}

.actions {
  display: flex;
  gap: 14px;
  margin-top: var(--space-1);
}

.actions button {
  padding: 0;
  background: none;
  border: 0;
  color: var(--color-accent);
  font: inherit;
  font-size: var(--font-size-small);
  font-weight: 500;
  cursor: pointer;
}

.actions .danger {
  color: var(--color-error);
}

.actions button[aria-disabled='true'] {
  color: var(--color-text-muted);
  cursor: default;
}

.actions button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
  border-radius: var(--radius-small);
}

.link:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
  border-radius: var(--radius-small);
}
</style>
