<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { projectIndicatorDescription, projectStatus } from '../../claude/status-summary'
import { t } from '../../i18n'
import { useClaudeStore } from '../../stores/claude'
import { useEditorStore } from '../../stores/editor'
import { useProjectsStore } from '../../stores/projects'
import ContextMenu from '../files/ContextMenu.vue'
import ProjectChooser from '../start/ProjectChooser.vue'
import ProjectTab from './ProjectTab.vue'
import {
  hasDragStarted,
  projectMenuItems,
  projectTabId,
  slotBefore,
  type ProjectMenuAction,
  type TabBox,
} from './tab-order'

/**
 * The project tabs in the title bar, and the button that opens another project. The active
 * projects are on the left, with "+" behind them; the parked ones (IDE-127) are on the right.
 */
const projects = useProjectsStore()
const claude = useClaudeStore()
const editor = useEditorStore()
const strip = useTemplateRef<HTMLElement>('strip')
const parkedStrip = useTemplateRef<HTMLElement>('parkedStrip')

/** The tabs, each with what the Claude sessions of its project are up to. */
const tabsOf = (list: readonly Project[]) =>
  list.map((project) => ({
    project,
    status: projectStatus(claude.stateOf(project.id)?.tabs ?? []),
    unsaved: editor.unsavedPathsOf(project.id).length > 0,
  }))
const unparkedTabs = computed(() => tabsOf(projects.unparked))
const parkedTabs = computed(() => tabsOf(projects.parked))
/** All tabs in the order that they are shown in: the keys follow it across both groups. */
const visual = computed(() => [...projects.unparked, ...projects.parked])

const tabElement = (id: string | null): HTMLElement | null =>
  id === null ? null : document.getElementById(projectTabId(id))

async function focusTab(id: string): Promise<void> {
  await nextTick()
  tabElement(id)?.focus()
}

/** With more tabs than fit, a group scrolls. The active tab is kept in sight. */
function revealActive(): void {
  const id = projects.activeId
  // Nothing may move under the pointer while a tab is dragged.
  if (id === null || drag.value) return
  const tab = tabElement(id)?.parentElement
  if (!tab) return
  if (!projects.isParked(id)) {
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return
  }
  // Not `scrollIntoView`: that would move the window's own overflow, too.
  const group = parkedStrip.value
  if (!group) return
  const from = tab.getBoundingClientRect()
  const within = group.getBoundingClientRect()
  if (from.left < within.left) group.scrollLeft -= within.left - from.left
  else if (from.right > within.right) group.scrollLeft += from.right - within.right
}
// An icon that appears on a tab changes its width, which can move the others. So does a tab
// that changes its place or its group.
watch(
  [
    () => projects.activeId,
    () =>
      [...unparkedTabs.value, ...parkedTabs.value]
        .map(({ project, status, unsaved }) => {
          return `${project.id}:${status ? projectIndicatorDescription(status) : ''}:${unsaved}`
        })
        .join(),
    () => projects.unparked.map((each) => each.id).join(),
    () => projects.parked.map((each) => each.id).join(),
  ],
  revealActive,
  { flush: 'post' },
)

// Both groups scroll, so both are watched: a parked tab that is active stays in sight, too.
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(revealActive)
  if (strip.value !== null) observer.observe(strip.value)
  if (parkedStrip.value !== null) observer.observe(parkedStrip.value)
})
watch(parkedStrip, (now, before) => {
  if (before) observer?.unobserve(before)
  if (now) observer?.observe(now)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  stopPress()
})

/** A mouse wheel only turns up and down; here that moves along the tabs. */
function scrollAlong(event: WheelEvent, group: HTMLElement | null): void {
  if (group === null || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
  group.scrollLeft += event.deltaY
}

/** Closes the project by the ×, the menu or a key, and keeps the focus on a tab in every case. */
async function closeProject(project: Project): Promise<void> {
  if (!(await projects.close(project.id))) {
    // Kept open: the focus is back on the tab, also after the menu has had it.
    await focusTab(project.id)
    return
  }
  await nextTick()
  tabElement(projects.activeId)?.focus()
}

// --- The context menu ---------------------------------------------------------------------

interface OpenMenu {
  x: number
  y: number
  id: string
  /** Where the focus was before a click opened the menu; none if the keyboard did. */
  returnTo: HTMLElement | null
}

/** The open context menu, for the project with this id. */
const menu = ref<OpenMenu | null>(null)
const menuProject = computed(() => (menu.value ? projects.find(menu.value.id) : undefined))
// A project that closes while its menu is open takes the menu along.
watch(menuProject, (project) => {
  if (!project) menu.value = null
})
const menuItems = computed(() => {
  const project = menuProject.value
  return project
    ? projectMenuItems({
        canLeft: projects.canMove(project.id, 'left'),
        canRight: projects.canMove(project.id, 'right'),
        parked: projects.isParked(project.id),
      })
    : []
})

/** Escape: the focus goes back to where it was, or to the tab if the keyboard opened the menu. */
function closeMenu(back: boolean): void {
  const open = menu.value
  menu.value = null
  if (!back || !open) return
  if (open.returnTo?.isConnected) open.returnTo.focus()
  else void focusTab(open.id)
}

async function chooseFromMenu(action: ProjectMenuAction): Promise<void> {
  const project = menuProject.value
  menu.value = null
  if (!project) return
  if (action === 'close') {
    await closeProject(project)
    return
  }
  if (action === 'left' || action === 'right') projects.move(project.id, action)
  else if (action === 'park') projects.park(project.id)
  else projects.unpark(project.id)
  // Focus stays on the tab that was changed.
  await focusTab(project.id)
}

/** The keys of a tab list: arrows, Home and End move and activate; Delete closes. */
function onKeydown(event: KeyboardEvent, project: Project): void {
  justDragged = false
  if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
    event.preventDefault()
    const box = tabElement(project.id)?.getBoundingClientRect()
    menu.value = { x: box?.left ?? 0, y: box?.bottom ?? 0, id: project.id, returnTo: null }
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    void closeProject(project)
    return
  }
  const order = visual.value
  const index = order.findIndex((each) => each.id === project.id)
  const count = order.length
  const targets: Partial<Record<string, number>> = {
    ArrowLeft: (index - 1 + count) % count,
    ArrowRight: (index + 1) % count,
    Home: 0,
    End: count - 1,
  }
  const target = order[targets[event.key] ?? -1]
  if (!target) return
  event.preventDefault()
  projects.activate(target.id)
  tabElement(target.id)?.focus()
}

// --- Dragging a tab -----------------------------------------------------------------------

interface Drag {
  id: string
  name: string
  /** Where the pointer is, for the copy of the tab that follows it. */
  x: number
  y: number
  /** Where the tab lands if let go now; null away from the title bar. */
  drop: { parked: boolean; before: string | null } | null
  /** The blue line at that place. */
  marker: { left: number; top: number; height: number } | null
}

const drag = ref<Drag | null>(null)
/** A press on a tab that may turn into a drag. */
let press: { id: string; x: number; y: number } | null = null
/** After a drag, the click that ends it must not activate the tab. Held until the next one. */
let justDragged = false
/** What had the focus before the last press: a right click moves it to the tab. */
let focusBeforePress: HTMLElement | null = null

/** While a tab is dragged, the whole title bar is a place to drop it, not to move the window. */
const markDragging = (on: boolean): void => {
  document.documentElement.toggleAttribute('data-project-tab-drag', on)
}

function onPress(event: PointerEvent, project: Project): void {
  const focused = document.activeElement
  focusBeforePress = focused instanceof HTMLElement ? focused : null
  justDragged = false
  if (event.button !== 0 || !event.isPrimary) return
  press = { id: project.id, x: event.clientX, y: event.clientY }
  if (event.currentTarget instanceof HTMLElement) {
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Without capture, the listeners on the window still see the pointer.
    }
  }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', cancelDrag)
  // A release that the page never sees, for example after a switch to another app.
  window.addEventListener('lostpointercapture', cancelDrag)
  window.addEventListener('blur', cancelDrag)
  window.addEventListener('keydown', onWindowKey, true)
}

function stopPress(): void {
  press = null
  drag.value = null
  markDragging(false)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', cancelDrag)
  window.removeEventListener('lostpointercapture', cancelDrag)
  window.removeEventListener('blur', cancelDrag)
  window.removeEventListener('keydown', onWindowKey, true)
}

function boxesOf(root: HTMLElement | null): TabBox[] {
  return [...(root?.querySelectorAll<HTMLElement>('.tab') ?? [])].map((element) => {
    const { left, right } = element.getBoundingClientRect()
    return { id: element.dataset.projectId ?? '', left, right }
  })
}

/** Where the tab would land with the pointer here, and where to draw the line. */
function aim(current: Drag, event: PointerEvent): void {
  current.x = event.clientX
  current.y = event.clientY
  // The whole title bar counts: right of the parked tabs is parked as well.
  const bar = strip.value?.closest('.title-bar')?.getBoundingClientRect()
  const inBar =
    bar !== undefined &&
    event.clientX >= bar.left &&
    event.clientX <= bar.right &&
    event.clientY >= bar.top - 24 &&
    event.clientY <= bar.bottom + 24
  if (!inBar) {
    current.drop = null
    current.marker = null
    return
  }
  const parkedBox = parkedStrip.value?.getBoundingClientRect()
  const toParked = parkedBox !== undefined && event.clientX >= parkedBox.left
  const boxes = boxesOf(toParked ? parkedStrip.value : strip.value).filter(
    (box) => box.id !== current.id,
  )
  const before = slotBefore(boxes, event.clientX)
  current.drop = { parked: toParked, before }
  const own = tabElement(current.id)?.getBoundingClientRect()
  const next = boxes.find((box) => box.id === before)
  const last = boxes.at(-1)
  // The "+" is not a place: past the last tab of the active group, the line is behind it.
  const left = next
    ? next.left - 2
    : last
      ? last.right + 1
      : toParked
        ? (parkedBox?.left ?? 0) + 8
        : (strip.value?.getBoundingClientRect().left ?? 0)
  current.marker = { left, top: (own?.top ?? 0) + 6, height: (own?.height ?? 36) - 8 }
}

function onPointerMove(event: PointerEvent): void {
  if (!press) return
  // The button was let go where the page did not see it.
  if (event.buttons === 0) {
    cancelDrag()
    return
  }
  if (!drag.value) {
    if (!hasDragStarted(press, { x: event.clientX, y: event.clientY })) return
    const project = projects.find(press.id)
    if (!project) {
      stopPress()
      return
    }
    drag.value = {
      id: project.id,
      name: project.name,
      x: event.clientX,
      y: event.clientY,
      drop: null,
      marker: null,
    }
    markDragging(true)
  }
  if (drag.value) aim(drag.value, event)
}

/** Ends the press. Whether a drag ran, the click that follows is not meant to activate. */
function endDrag(): void {
  const dragged = drag.value !== null
  stopPress()
  if (dragged) justDragged = true
}

function onPointerUp(): void {
  const finished = drag.value ? { ...drag.value } : null
  endDrag()
  if (finished?.drop) projects.place(finished.id, finished.drop.parked, finished.drop.before)
}

function cancelDrag(): void {
  endDrag()
}

function onWindowKey(event: KeyboardEvent): void {
  // Only a drag that runs is cancelled; before that, Escape is for whoever asked.
  if (event.key !== 'Escape' || !drag.value) return
  event.preventDefault()
  event.stopPropagation()
  cancelDrag()
}

function choose(project: Project): void {
  if (justDragged) {
    justDragged = false
    return
  }
  projects.activate(project.id)
}

function openMenu(event: MouseEvent, project: Project): void {
  if (drag.value) return
  const returnTo = focusBeforePress === tabElement(project.id) ? null : focusBeforePress
  menu.value = { x: event.clientX, y: event.clientY, id: project.id, returnTo }
}
</script>

<template>
  <div
    ref="strip"
    class="strip"
    role="tablist"
    :aria-label="t('projects.tabs.open')"
    @wheel.passive="scrollAlong($event, strip)"
  >
    <ProjectTab
      v-for="{ project, status, unsaved } in unparkedTabs"
      :key="project.id"
      :project="project"
      :status="status"
      :unsaved="unsaved"
      :active="project.id === projects.activeId"
      :parked="false"
      :ghost="drag?.id === project.id"
      @choose="choose(project)"
      @keydown="onKeydown($event, project)"
      @press="onPress($event, project)"
      @menu="openMenu($event, project)"
      @close="closeProject(project)"
    />
  </div>
  <button
    type="button"
    class="add"
    :aria-label="t('projects.tabs.add')"
    :title="t('projects.tabs.add')"
    @click="projects.openFromDialog()"
  >
    +
  </button>
  <!-- The free room between the groups: it gives way first, and it moves the window. -->
  <span class="gap" />
  <div
    v-if="parkedTabs.length > 0 || drag"
    ref="parkedStrip"
    class="parked"
    :class="{
      'parked--empty': parkedTabs.length === 0,
      'parked--target': drag?.drop?.parked === true,
    }"
    :role="parkedTabs.length > 0 ? 'tablist' : undefined"
    :aria-label="parkedTabs.length > 0 ? t('projects.tabs.parked') : undefined"
    data-testid="parked-projects"
    @wheel.passive="scrollAlong($event, parkedStrip)"
  >
    <ProjectTab
      v-for="{ project, status, unsaved } in parkedTabs"
      :key="project.id"
      :project="project"
      :status="status"
      :unsaved="unsaved"
      :active="project.id === projects.activeId"
      :parked="true"
      :ghost="drag?.id === project.id"
      @choose="choose(project)"
      @keydown="onKeydown($event, project)"
      @press="onPress($event, project)"
      @menu="openMenu($event, project)"
      @close="closeProject(project)"
    />
  </div>
  <ProjectChooser />
  <ContextMenu
    v-if="menu && menuProject"
    :label="t('projects.tabs.menu', { name: menuProject.name })"
    :x="menu.x"
    :y="menu.y"
    :items="menuItems"
    @choose="chooseFromMenu"
    @close="closeMenu"
  />
  <template v-if="drag">
    <div class="float" :style="{ left: `${drag.x}px`, top: `${drag.y - 18}px` }">
      {{ drag.name }}
    </div>
    <div
      v-if="drag.marker"
      class="marker"
      data-testid="drop-marker"
      :style="{
        left: `${drag.marker.left}px`,
        top: `${drag.marker.top}px`,
        height: `${drag.marker.height}px`,
      }"
    />
  </template>
  <span id="project-tabs-keys" hidden>{{ t('projects.tabs.keys') }}</span>
  <span id="project-tabs-parked" hidden>{{ t('projects.tabs.parkedState') }}</span>
</template>

<style>
/* While a tab is dragged: the title bar is no place to move the window, which would take the
   pointer away from the page; and the pointer shows that something is held. Important, because
   the rule that makes the bar a handle on a Mac is the more specific one (WorkbenchLayout). */
html[data-project-tab-drag] .title-bar {
  -webkit-app-region: no-drag !important;
}

html[data-project-tab-drag],
html[data-project-tab-drag] * {
  cursor: grabbing !important;
}
</style>

<style scoped>
button {
  padding: 0;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

/* The active group. Tabs shrink to their minimum first, then the strip scrolls; it never gets
   narrower than a tab. The overlap of 1 px lets the active tab cover the line under the title
   bar. */
.strip {
  display: flex;
  flex: 0 1 auto;
  gap: var(--space-1);
  min-width: 120px;
  margin-bottom: -1px;
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-app-region: no-drag;
}

/* What is left between the groups gives way before anything scrolls. */
.gap {
  flex: 1 1 0;
  align-self: stretch;
  min-width: 0;
}

/* The parked group, at the right end. It gives way after the room between the groups, and has
   its own limit: more than half of the room scrolls, so the active tabs keep theirs. */
.parked {
  display: flex;
  flex: 0 1 auto;
  gap: var(--space-1);
  min-width: 0;
  max-width: 50%;
  margin-bottom: -1px;
  overflow-x: auto;
  scrollbar-width: none;
  border-radius: 8px 8px 0 0;
  -webkit-app-region: no-drag;
}

/* While a tab is dragged and nothing is parked yet: a place to drop it on. */
.parked--empty {
  flex: none;
  min-width: 140px;
  height: 36px;
  outline: 1px dashed color-mix(in srgb, var(--color-accent) 40%, transparent);
  outline-offset: -1px;
}

.parked--target {
  background: color-mix(in srgb, var(--color-accent) 10%, transparent);
  outline: 1px dashed color-mix(in srgb, var(--color-accent) 60%, transparent);
  outline-offset: -1px;
}

.add {
  flex: none;
  width: 32px;
  height: 34px;
  margin-bottom: 1px;
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  font-size: var(--font-size-title);
}

.add:hover {
  background: var(--color-rail);
}

.add:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -3px;
}

/* The copy of the tab that follows the pointer. */
.float {
  position: fixed;
  z-index: var(--z-drag);
  display: flex;
  align-items: center;
  min-height: 36px;
  padding: 0 var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: 8px 8px 0 0;
  box-shadow: var(--shadow-menu);
  color: var(--color-text);
  font-weight: 600;
  pointer-events: none;
  transform: translate(8px, -3px) rotate(-1deg);
  white-space: nowrap;
}

/* Where the tab lands. */
.marker {
  position: fixed;
  z-index: var(--z-drag);
  width: 2px;
  background: var(--color-accent);
  border-radius: 1px;
  pointer-events: none;
}

.marker::before {
  content: '';
  position: absolute;
  top: -3px;
  left: -3px;
  width: 8px;
  height: 8px;
  background: var(--color-accent);
  border-radius: 50%;
}
</style>
