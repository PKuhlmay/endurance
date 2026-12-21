<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { allFilterId, type JiraFilter } from '../../../../shared/jira'
import { usePointerDrag } from '../../composables/use-pointer-drag'
import { placeAfterDrop, slotAt } from '../../jira/filter-order'
import { t } from '../../i18n'
import ContextMenu from '../app/ContextMenu.vue'

/**
 * The saved filters as a row of buttons, one of them in use, and the search box. The buttons can
 * be dragged into another place, or moved from the context menu; "Alle" stays in front.
 */
const props = defineProps<{ filters: JiraFilter[]; activeId: string }>()
const emit = defineEmits<{
  use: [id: string]
  create: []
  edit: [id: string]
  rename: [id: string]
  remove: [id: string]
  /** `to` is the place of the filter in the row afterwards. */
  move: [id: string, to: number]
}>()
const search = defineModel<string>('search', { required: true })

type Action = 'edit' | 'rename' | 'left' | 'right' | 'remove'
const menu = ref<{ id: string; x: number; y: number } | null>(null)
const bar = useTemplateRef<HTMLElement>('bar')

/** The first place of the row that a filter may take: "Alle" keeps the one before it. */
const firstPlace = computed(() => (props.filters[0]?.id === allFilterId ? 1 : 0))

const menuItems = computed(() => {
  const id = menu.value?.id
  const index = props.filters.findIndex((each) => each.id === id)
  const movable = id !== allFilterId && index >= 0
  return [
    { action: 'edit' as const, label: t('jira.filterBar.menuEdit') },
    { action: 'rename' as const, label: t('jira.filterBar.menuRename') },
    {
      action: 'left' as const,
      label: t('jira.filterBar.menuLeft'),
      disabled: !movable || index <= firstPlace.value,
    },
    {
      action: 'right' as const,
      label: t('jira.filterBar.menuRight'),
      disabled: !movable || index >= props.filters.length - 1,
    },
    { action: 'remove' as const, label: t('jira.filterBar.menuRemove'), disabled: id === allFilterId },
  ]
})

/** Puts the focus on a filter's button once the row has been drawn anew. */
async function focusFilter(id: string): Promise<void> {
  await nextTick()
  bar.value?.querySelector<HTMLElement>(`[data-filter-id="${CSS.escape(id)}"]`)?.focus()
}

/** What the pointer has to move before a press counts as a drag and not as a click. */
const dragThreshold = 5

interface Press {
  id: string
  from: number
  x: number
  y: number
}

/** The marker is where the filter would land; none if that is where it is already. */
const drag = ref<{
  id: string
  target: number
  marker: { left: number; top: number; height: number } | null
} | null>(null)

const pointerDrag = usePointerDrag<Press>({
  threshold: dragThreshold,
  move(event, press) {
    const items = [...(bar.value?.querySelectorAll<HTMLElement>('.filter-item') ?? [])]
    const boxes = items.map((item) => item.getBoundingClientRect())
    const slot = slotAt(boxes, event.clientX, event.clientY, firstPlace.value)
    const target = placeAfterDrop(press.from, slot)
    const row = bar.value?.querySelector('.filters')?.getBoundingClientRect()
    // Before the filter that this one would go in front of; after the last one at the very end.
    const next = boxes[slot]
    const before = boxes[slot - 1]
    const line = next ?? before
    const marker =
      target === press.from || !row || !line
        ? null
        : { left: (next ? next.left - 3 : line.right + 3) - row.left, top: line.top - row.top, height: line.height }
    drag.value = { id: press.id, target, marker }
  },
  end(reason, dragged) {
    const finished = drag.value
    drag.value = null
    if (!dragged) return
    // The click that ends a drag must not choose the filter, however it ended.
    if (reason === 'cancel') return
    swallowClick()
    if (reason === 'drop' && finished?.marker) {
      emit('move', finished.id, finished.target)
      void focusFilter(finished.id)
    }
  },
})

function onPointerDown(id: string, event: PointerEvent): void {
  if (event.button !== 0 || id === allFilterId) return
  pointerDrag.begin(event, {
    id,
    from: props.filters.findIndex((each) => each.id === id),
    x: event.clientX,
    y: event.clientY,
  })
}

/**
 * The click that ends a drag must not choose the filter. After Escape it comes only when the
 * mouse is let go, however long that takes, so this waits for it until the next press.
 */
function swallowClick(): void {
  const end = (): void => {
    window.removeEventListener('click', swallow, true)
    window.removeEventListener('pointerdown', end, true)
    window.removeEventListener('keydown', end, true)
  }
  const swallow = (event: Event): void => {
    event.stopPropagation()
    end()
  }
  window.addEventListener('click', swallow, true)
  window.addEventListener('pointerdown', end, true)
  window.addEventListener('keydown', end, true)
}



/** Escape empties the box; only with it empty already, Escape closes the window. */
function clearSearch(event: KeyboardEvent): void {
  if (search.value === '') return
  event.preventDefault()
  event.stopPropagation()
  search.value = ''
}

function openMenu(id: string, x: number, y: number): void {
  menu.value = { id, x, y }
}

function openMenuAtKey(id: string, event: KeyboardEvent): void {
  if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
  event.preventDefault()
  if (!(event.currentTarget instanceof HTMLElement)) return
  const box = event.currentTarget.getBoundingClientRect()
  openMenu(id, box.left, box.bottom)
}

function choose(action: Action): void {
  const id = menu.value?.id
  menu.value = null
  if (id === undefined) return
  if (action === 'edit') emit('edit', id)
  else if (action === 'rename') emit('rename', id)
  else if (action === 'left' || action === 'right') {
    const index = props.filters.findIndex((each) => each.id === id)
    emit('move', id, action === 'left' ? index - 1 : index + 1)
    // The menu had the focus; the moved filter gets it.
    void focusFilter(id)
  } else {
    emit('remove', id)
    // The filter and the menu that had the focus are gone; "Alle" is always there.
    void focusFilter(allFilterId)
  }
}

/** Back to the button the menu came from. */
function closeMenu(back: boolean): void {
  const id = menu.value?.id
  menu.value = null
  if (back && id !== undefined) {
    bar.value?.querySelector<HTMLElement>(`[data-filter-id="${CSS.escape(id)}"]`)?.focus()
  }
}
</script>

<template>
  <div class="bar" :class="{ dragging: drag }" ref="bar">
    <div class="filters" role="group" :aria-label="t('jira.filterBar.label')">
      <span
        v-for="filter in filters"
        :key="filter.id"
        class="filter-item"
        :class="{ active: filter.id === activeId, lifted: drag?.id === filter.id }"
      >
        <button
          type="button"
          class="filter"
          data-testid="jira-filter"
          :data-filter-id="filter.id"
          :aria-current="filter.id === activeId ? 'true' : undefined"
          :title="filter.name"
          @click="emit('use', filter.id)"
          @pointerdown="onPointerDown(filter.id, $event)"
          @contextmenu.prevent="openMenu(filter.id, $event.clientX, $event.clientY)"
          @keydown="openMenuAtKey(filter.id, $event)"
        >
          {{ filter.name }}
        </button>
        <button
          v-if="filter.id === activeId"
          type="button"
          class="edit"
          data-testid="jira-filter-edit"
          :aria-label="t('jira.filterBar.edit', { name: filter.name })"
          :title="t('jira.filterBar.edit', { name: filter.name })"
          @click="emit('edit', filter.id)"
        >
          <span aria-hidden="true">✎</span>
        </button>
      </span>
      <button type="button" class="filter add" @click="emit('create')">
        {{ t('jira.filterBar.create') }}
      </button>
      <span
        v-if="drag?.marker"
        class="drop-marker"
        data-testid="jira-filter-drop-marker"
        aria-hidden="true"
        :style="{
          left: `${drag.marker.left}px`,
          top: `${drag.marker.top}px`,
          height: `${drag.marker.height}px`,
        }"
      ></span>
    </div>
    <input
      v-model="search"
      type="search"
      class="field search"
      :placeholder="t('jira.filterBar.searchPlaceholder')"
      :aria-label="t('jira.filterBar.searchLabel')"
      autocomplete="off"
      @keydown.esc="clearSearch"
    />
    <ContextMenu
      v-if="menu"
      :label="t('jira.filterBar.label')"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
      @choose="choose"
      @close="closeMenu"
    />
  </div>
</template>

<style scoped>
.bar {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: var(--space-2) 0;
}

.filters {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-15);
}

.bar.dragging {
  user-select: none;
}

.bar.dragging .filter {
  cursor: grabbing;
}

.filter-item.lifted {
  opacity: 0.55;
}

/* Where the dragged filter lands: a line in the gap in front of the filter it goes before. */
.drop-marker {
  position: absolute;
  width: 2px;
  margin-left: -1px;
  background: var(--color-accent);
  border-radius: 2px;
  pointer-events: none;
}

.filter {
  /* A long name is cut short inside the pill, not run out of it. */
  min-width: 0;
  max-width: 100%;
  min-height: 26px;
  padding: 0 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-pill);
  font-size: var(--font-size-small);
}

.filter:hover {
  background: var(--color-hover);
}

/* The filters exclude each other: the one in use is current, none of them is "pressed". */
.filter[aria-current='true'] {
  background: var(--color-selection);
  border-color: var(--color-accent);
  font-weight: 600;
}

.filter.add {
  border-style: dashed;
  color: var(--color-text-secondary);
}

/* The active filter and its edit button read as one piece. */
.filter-item {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
}

.filter-item.active .filter {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.edit {
  display: grid;
  flex: none;
  place-items: center;
  width: 26px;
  height: 26px;
  background: var(--color-selection);
  border: 1px solid var(--color-accent);
  border-left-color: var(--color-line-strong);
  border-radius: 0 var(--radius-pill) var(--radius-pill) 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

.edit:hover {
  background: var(--color-hover);
  color: var(--color-text);
}

</style>
