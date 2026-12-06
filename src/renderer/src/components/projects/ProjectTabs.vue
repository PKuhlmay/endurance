<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { projectIndicator, projectIndicatorText } from '../../claude/status-summary'
import { useClaudeStore } from '../../stores/claude'
import { useProjectsStore } from '../../stores/projects'
import ProjectChooser from '../start/ProjectChooser.vue'

/** The project tabs in the title bar, and the button that opens another project. */
const projects = useProjectsStore()
const claude = useClaudeStore()
const strip = useTemplateRef<HTMLElement>('strip')

/** The tabs, each with what the Claude sessions of its project are up to. */
const tabs = computed(() =>
  projects.projects.map((project) => ({
    project,
    indicator: projectIndicator(claude.stateOf(project.id)?.tabs ?? []),
  })),
)

const tabId = (id: string): string => `project-tab-${id}`
const nameId = (id: string): string => `project-tab-name-${id}`
const indicatorId = (id: string): string => `project-tab-indicator-${id}`
const tabElement = (id: string | null): HTMLElement | null =>
  id === null ? null : (strip.value?.querySelector<HTMLElement>(`#${tabId(id)}`) ?? null)

/** With more tabs than fit, the strip scrolls. The active tab is kept in sight. */
function revealActive(): void {
  tabElement(projects.activeId)?.parentElement?.scrollIntoView({
    block: 'nearest',
    inline: 'nearest',
  })
}
// A word that appears on a tab changes its width, which can move the others.
watch(
  [() => projects.activeId, () => tabs.value.map(({ indicator }) => indicator).join()],
  revealActive,
  { flush: 'post' },
)

let observer: ResizeObserver | undefined
onMounted(() => {
  if (strip.value === null) return
  observer = new ResizeObserver(revealActive)
  observer.observe(strip.value)
})
onBeforeUnmount(() => observer?.disconnect())

/** A mouse wheel only turns up and down; here that moves along the tabs. */
function scrollAlong(event: WheelEvent): void {
  if (strip.value === null || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
  strip.value.scrollLeft += event.deltaY
}

async function closeWithKeyboard(project: Project): Promise<void> {
  if (!(await projects.close(project.id))) return
  await nextTick()
  tabElement(projects.activeId)?.focus()
}

/** The keys of a tab list: arrows, Home and End move and activate; Delete closes. */
function onKeydown(event: KeyboardEvent, index: number, project: Project): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    void closeWithKeyboard(project)
    return
  }
  const count = projects.projects.length
  const targets: Partial<Record<string, number>> = {
    ArrowLeft: (index - 1 + count) % count,
    ArrowRight: (index + 1) % count,
    Home: 0,
    End: count - 1,
  }
  const target = projects.projects[targets[event.key] ?? -1]
  if (!target) return
  event.preventDefault()
  projects.activate(target.id)
  tabElement(target.id)?.focus()
}
</script>

<template>
  <div
    ref="strip"
    class="strip"
    role="tablist"
    aria-label="Offene Projekte"
    @wheel.passive="scrollAlong"
  >
    <div
      v-for="({ project, indicator }, index) in tabs"
      :key="project.id"
      class="tab"
      :class="{
        'tab--active': project.id === projects.activeId,
        'tab--with-indicator': indicator !== null,
      }"
      role="presentation"
    >
      <button
        :id="tabId(project.id)"
        type="button"
        class="select"
        role="tab"
        :aria-selected="project.id === projects.activeId"
        :aria-labelledby="nameId(project.id)"
        :aria-describedby="
          indicator ? `${indicatorId(project.id)} project-tabs-keys` : 'project-tabs-keys'
        "
        :tabindex="project.id === projects.activeId ? 0 : -1"
        :title="project.root"
        @click="projects.activate(project.id)"
        @keydown="onKeydown($event, index, project)"
      >
        <span :id="nameId(project.id)" class="name">{{ project.name }}</span>
        <span
          v-if="indicator"
          :id="indicatorId(project.id)"
          class="indicator"
          :class="`indicator--${indicator}`"
          :data-indicator="indicator"
          >{{ projectIndicatorText[indicator] }}</span
        >
      </button>
      <!-- For the mouse. The keyboard and screen readers close with Delete on the tab, because
           a tab list may only contain tabs. -->
      <button
        type="button"
        class="close"
        tabindex="-1"
        aria-hidden="true"
        :title="`${project.name} schließen`"
        @mousedown.prevent
        @click="projects.close(project.id)"
      >
        ×
      </button>
    </div>
  </div>
  <button
    type="button"
    class="add"
    aria-label="Weiteres Projekt öffnen"
    title="Weiteres Projekt öffnen"
    @click="projects.openFromDialog()"
  >
    +
  </button>
  <ProjectChooser />
  <span id="project-tabs-keys" hidden>Rückschritt- oder Entfernen-Taste schließt das Projekt.</span>
</template>

<style scoped>
button {
  padding: 0;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

/* Tabs shrink to their minimum first, then the strip scrolls. The overlap of 1 px lets the
   active tab cover the line under the title bar. */
.strip {
  display: flex;
  gap: 4px;
  min-width: 0;
  margin-bottom: -1px;
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-app-region: no-drag;
}

.tab {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  min-width: 112px;
  max-width: 220px;
  height: 36px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 8px 8px 0 0;
  color: var(--color-text-secondary);
}

.tab--active {
  background: var(--color-surface);
  border-color: var(--color-line);
  color: var(--color-text);
  font-weight: 600;
}

/* Room for the word about its Claude sessions, with some of the name left. */
.tab--with-indicator {
  min-width: 190px;
  max-width: 300px;
}

.select {
  display: flex;
  flex: 1;
  align-items: center;
  align-self: stretch;
  gap: 8px;
  min-width: 0;
  padding: 0 4px 0 12px;
  overflow: hidden;
  border-radius: 7px 0 0;
  white-space: nowrap;
}

.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.indicator {
  flex: none;
  padding: 1px 7px;
  border-radius: 9px;
  font-size: var(--font-size-status);
  font-weight: 500;
}

.indicator--working {
  background: var(--color-working-surface);
  color: var(--color-working);
}

.indicator--waiting {
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

.close {
  flex: none;
  width: 22px;
  height: 22px;
  margin-right: 6px;
  border-radius: 5px;
  color: var(--color-text-muted);
  font-weight: 400;
  line-height: 1;
}

.close:hover,
.add:hover {
  background: var(--color-rail);
}

.add {
  flex: none;
  width: 32px;
  height: 34px;
  margin-bottom: 1px;
  border-radius: 7px;
  color: var(--color-text-secondary);
  font-size: 18px;
}

.select:focus-visible,
.add:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -3px;
}
</style>
