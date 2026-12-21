<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import type { JiraIssue, JiraKind } from '../../../../shared/jira'
import type { JiraRow } from '../../../../shared/jira-tree'
import { announce } from '../../a11y/announcer'
import { locale, t } from '../../i18n'
import { rowPositions } from './tree-position'

/**
 * The tickets as a tree: epic, then story, task or bug, then subtask. Arrow keys walk it, right
 * and left unfold and fold, Enter shows the description of the ticket in focus.
 */
const props = defineProps<{ rows: JiraRow[] }>()
const emit = defineEmits<{ fold: [id: string]; open: [key: string] }>()

const tree = useTemplateRef<HTMLElement>('tree')
/** The row that takes the Tab key: the last one focused, or the first. */
const current = ref<string | null>(null)
/** Tickets whose description is open; not kept. */
const described = ref(new Set<string>())

/** A flat tree: every row says its own place among its siblings. */
const positions = computed(() => rowPositions(props.rows))

const tabbable = computed(() =>
  props.rows.some(({ id }) => id === current.value) ? current.value : (props.rows[0]?.id ?? null),
)

const letters: Record<JiraKind, string> = { epic: 'E', story: 'S', task: 'T', bug: 'B', subtask: 'U' }
const kindName = (kind: JiraKind): string => t(`jira.kind.${kind}`)

/** Review and test get their own color; the rest follows Jira's category. */
function statusClass(issue: JiraIssue): string {
  if (/review|test/i.test(issue.status)) return 'review'
  return issue.statusCategory === 'new' ? 'open' : 'progress'
}

const percent = (progress: { done: number; total: number }): number =>
  progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100)

/** The name of a row: what it shows, in one piece (the arrow and the bar are not part of it). */
function rowName(row: JiraRow): string {
  if (row.node === null) return t('jira.withoutEpic')
  const { issue, progress, plain } = row.node
  if (plain) return issue.summary
  const parts = [`${t('jira.tree.kindPrefix', { kind: kindName(issue.kind) })}${issue.key} ${issue.summary}`]
  if (progress) parts.push(t('jira.tree.progress', { done: progress.done, total: progress.total }))
  parts.push(issue.status)
  return parts.join(', ')
}

function toggleDescription(id: string, key: string): void {
  const next = new Set(described.value)
  const closed = next.delete(id)
  if (!closed) next.add(id)
  described.value = next
  // The description lies beside the row, not in it: the user is told that it came or went.
  announce(t(closed ? 'jira.tree.detailClosed' : 'jira.tree.detailOpened', { key }))
}

/** A group row, or an epic: what a click does with it. */
function activate(row: JiraRow): void {
  current.value = row.id
  if (row.node === null || row.node.plain) emit('fold', row.id)
  else toggleDescription(row.id, row.node.issue.key)
}

function focusRow(id: string | undefined): void {
  if (id === undefined) return
  current.value = id
  void nextTick(() =>
    tree.value?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`)?.focus(),
  )
}

/**
 * Everything the template reads for a row. A row whose values are the same is not rendered again
 * (IDE-184): an arrow key then costs two rows, not all of them. The handlers of such a row are
 * the ones of its last rendering, so they may only use what is in here, and never its index.
 */
function shownOf(row: JiraRow, position: { size: number; position: number } | undefined): unknown[] {
  return [
    locale.value,
    row.level,
    row.expandable,
    row.expanded,
    row.node?.issue,
    row.node?.plain,
    row.node?.progress?.done,
    row.node?.progress?.total,
    position?.size,
    position?.position,
    row.id === tabbable.value,
    described.value.has(row.id),
  ]
}

function onKeydown(event: KeyboardEvent, id: string): void {
  // Keys of the buttons inside a row stay with them.
  if (event.target !== event.currentTarget) return
  const index = props.rows.findIndex((each) => each.id === id)
  const row = props.rows[index]
  if (!row) return
  const move = (to: number): void => {
    event.preventDefault()
    focusRow(props.rows[Math.max(0, Math.min(props.rows.length - 1, to))]?.id)
  }
  if (event.key === 'ArrowDown') move(index + 1)
  else if (event.key === 'ArrowUp') move(index - 1)
  else if (event.key === 'Home') move(0)
  else if (event.key === 'End') move(props.rows.length - 1)
  else if (event.key === 'ArrowRight') {
    event.preventDefault()
    if (row.expandable && !row.expanded) emit('fold', row.id)
    else if (row.expanded) move(index + 1)
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    if (row.expanded) emit('fold', row.id)
    else {
      // To the row it hangs from: the nearest one above that is one level up.
      const parent = props.rows.findLastIndex((each, at) => at < index && each.level < row.level)
      if (parent >= 0) move(parent)
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    activate(row)
  }
}
</script>

<template>
  <ul ref="tree" role="tree" :aria-label="t('jira.tree.label')" class="tree">
    <!-- The shell has no role of its own, so that the description can lie beside its treeitem (IDE-173). -->
    <li
      v-for="(row, index) in rows"
      :key="row.id"
      v-memo="shownOf(row, positions[index])"
      role="none"
      class="item"
    >
      <div
        role="treeitem"
        class="row"
        :class="{
          group: row.node === null || row.node.plain,
          epic: row.node?.issue.kind === 'epic' && !row.node.plain,
          nested: row.level > 1,
        }"
        data-testid="jira-row"
        :data-row-id="row.id"
        :aria-label="rowName(row)"
        :aria-level="row.level"
        :aria-setsize="positions[index]?.size"
        :aria-posinset="positions[index]?.position"
        :aria-expanded="row.expandable ? row.expanded : undefined"
        :tabindex="row.id === tabbable ? 0 : -1"
        :style="{ marginLeft: `${(row.level - 1) * 16}px` }"
        @keydown="onKeydown($event, row.id)"
        @focus.self="current = row.id"
        @click="activate(row)"
      >
        <button
          v-if="row.expandable"
          type="button"
          class="arrow"
          tabindex="-1"
          :class="{ open: row.expanded }"
          :aria-label="row.expanded ? t('jira.tree.collapse') : t('jira.tree.expand')"
          @click.stop="emit('fold', row.id)"
        />
        <!-- The triangle is drawn in CSS, so that it is no text of the row. -->
        <span v-else class="spacer" />

        <template v-if="row.node === null">
          <span class="title">{{ t('jira.withoutEpic') }}</span>
        </template>
        <template v-else-if="row.node.plain">
          <span class="title">{{ row.node.issue.summary }}</span>
        </template>
        <template v-else>
          <span
            class="badge"
            :class="`kind-${row.node.issue.kind}`"
            :title="kindName(row.node.issue.kind)"
            ><span class="visually-hidden">{{
              t('jira.tree.kindPrefix', { kind: kindName(row.node.issue.kind) })
            }}</span
            ><span aria-hidden="true">{{ letters[row.node.issue.kind] }}</span></span
          >
          <span class="key">{{ row.node.issue.key }}</span>
          <span class="title">{{ row.node.issue.summary }}</span>
          <template v-if="row.node.progress">
            <span
              class="bar"
              role="img"
              :aria-label="
                t('jira.tree.progress', {
                  done: row.node.progress.done,
                  total: row.node.progress.total,
                })
              "
              ><span :style="{ width: `${percent(row.node.progress)}%` }"
            /></span>
            <span class="count" aria-hidden="true"
              >{{ row.node.progress.done }}/{{ row.node.progress.total }}</span
            >
          </template>
          <span
            class="status"
            :class="statusClass(row.node.issue)"
            :title="row.node.issue.status"
            >{{ row.node.issue.status }}</span
          >
        </template>
      </div>

      <!-- Beside the row, not in it: a treeitem holds no buttons. A group is the one child a tree allows besides items. -->
      <div
        v-if="row.node && !row.node.plain && described.has(row.id)"
        role="group"
        class="detail"
        :aria-label="t('jira.tree.detail', { key: row.node.issue.key })"
        :style="{ marginLeft: `${(row.level - 1) * 16 + 28}px` }"
      >
        <p class="description">
          {{ row.node.issue.description || t('jira.tree.noDescription') }}
        </p>
        <button type="button" class="button button--small" @click="emit('open', row.node.issue.key)">
          {{ t('jira.tree.openInBrowser') }}
        </button>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.tree,
.item {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row:focus-visible {
  outline-offset: var(--focus-offset-inset);
  border-radius: var(--radius);
}

.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--row-height-roomy);
  padding: var(--space-05) var(--space-2) var(--space-05) var(--space-1);
  cursor: pointer;
}

.row:hover {
  background: var(--color-hover);
}

/* The line that shows what hangs below what. */
.row.nested {
  border-left: 1px solid var(--color-line);
}

.row.epic {
  margin-top: var(--space-15);
  background: var(--color-ground);
  border-radius: var(--radius);
  font-weight: 600;
}

.row.group {
  margin-top: var(--space-15);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  font-weight: 600;
}

.arrow {
  display: grid;
  flex: none;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: var(--radius-small);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.arrow::before {
  content: '▸';
}

.arrow.open::before {
  content: '▾';
}

.arrow:hover {
  background: var(--color-hover);
}

.spacer {
  flex: none;
  width: 18px;
}

.badge {
  display: grid;
  flex: none;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: var(--radius-small);
  color: var(--color-jira-badge-text);
  font-size: var(--font-size-status);
  font-weight: 700;
}

.kind-epic {
  background: var(--color-jira-epic);
}

.kind-story {
  background: var(--color-jira-story);
}

.kind-task {
  background: var(--color-jira-task);
}

.kind-bug {
  background: var(--color-jira-bug);
}

.kind-subtask {
  background: var(--color-jira-subtask);
}

.key {
  flex: none;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bar {
  flex: none;
  width: 56px;
  height: 6px;
  overflow: hidden;
  background: var(--color-line);
  border-radius: var(--radius-small);
}

.bar > span {
  display: block;
  height: 100%;
  background: var(--color-success);
}

.count {
  flex: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.status {
  /* A long status is cut short and leaves room for the title. */
  flex: 0 1 auto;
  min-width: 0;
  max-width: 40%;
  overflow: hidden;
  padding: 1px var(--space-2);
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: var(--radius-pill);
  font-size: var(--font-size-small);
  font-weight: 500;
}

.status.open {
  background: var(--color-line);
  color: var(--color-text-secondary);
}

.status.progress {
  background: var(--color-jira-progress-surface);
  color: var(--color-jira-progress);
}

.status.review {
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

.detail {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: flex-start;
  padding: var(--space-05) var(--space-2) 10px;
}

.description {
  margin: 0;
  color: var(--color-text-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
