<script setup lang="ts">
import { computed } from 'vue'
import type { Project } from '../../../../shared/projects'
import { projectIndicatorDescription, type ProjectStatus } from '../../claude/status-summary'
import { t } from '../../i18n'
import { projectTabId, projectViewIds } from './tab-order'

/** One tab of a project in the title bar: its name, what its Claude sessions do, and the ×. */
const props = defineProps<{
  project: Project
  /** What the Claude sessions of the project do; null while none works or waits. */
  status: ProjectStatus | null
  active: boolean
  /** Shown in the parked group (IDE-127). */
  parked: boolean
  /** The tab is being dragged: it stays as a faint place holder. */
  ghost: boolean
  /** A file of the project holds text that is not saved (IDE-192). */
  unsaved: boolean
}>()
const emit = defineEmits<{
  choose: []
  keydown: [event: KeyboardEvent]
  press: [event: PointerEvent]
  menu: [event: MouseEvent]
  close: []
}>()

const nameId = computed(() => `project-tab-name-${props.project.id}`)
const indicatorId = computed(() => `project-tab-indicator-${props.project.id}`)
const unsavedId = computed(() => `project-tab-unsaved-${props.project.id}`)
const rootId = computed(() => `project-tab-root-${props.project.id}`)
const description = computed(() => (props.status ? projectIndicatorDescription(props.status) : ''))
/** More than one waiting session: the pill says how many. */
const count = computed(() =>
  props.status?.indicator === 'waiting' && props.status.waiting > 1 ? props.status.waiting : null,
)
const describedBy = computed(() =>
  [
    props.unsaved ? unsavedId.value : null,
    props.status ? indicatorId.value : null,
    props.parked ? 'project-tabs-parked' : null,
    'project-tabs-keys',
    rootId.value,
  ]
    .filter((id) => id !== null)
    .join(' '),
)
</script>

<template>
  <div
    class="tab"
    :class="{
      'tab--active': active,
      'tab--parked': parked,
      'tab--ghost': ghost,
      'tab--with-indicator': status !== null,
    }"
    :data-project-id="project.id"
    role="presentation"
    @contextmenu.prevent="emit('menu', $event)"
  >
    <button
      :id="projectTabId(project.id)"
      type="button"
      class="select"
      role="tab"
      :aria-selected="active"
      :aria-controls="active ? projectViewIds(project.id) : undefined"
      :aria-labelledby="nameId"
      :aria-describedby="describedBy"
      :tabindex="active ? 0 : -1"
      :title="project.root"
      @click="emit('choose')"
      @keydown="emit('keydown', $event)"
      @pointerdown="emit('press', $event)"
    >
      <span :id="nameId" class="name">{{ project.name }}</span>
      <!-- IDE-192: text that is not saved, also in a project that is not in front. A dot, and
           words for screen readers (the tab's description) and for the mouse (the tooltip). -->
      <span v-if="unsaved" class="unsaved" :title="t('projects.tab.unsaved')">
        <span :id="unsavedId" class="visually-hidden">{{ t('projects.tab.unsaved') }}</span>
      </span>
      <!-- IDE-127: an icon instead of the words. The words are the tooltip, and they are what a
           screen reader gets, through aria-describedby on the tab. -->
      <span
        v-if="status"
        :id="indicatorId"
        class="indicator"
        :class="`indicator--${status.indicator}`"
        :data-indicator="status.indicator"
        :title="description"
      >
        <svg
          v-if="status.indicator === 'working'"
          class="spin"
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <circle
            cx="8"
            cy="8"
            r="5.5"
            fill="none"
            stroke="currentColor"
            stroke-opacity=".3"
            stroke-width="2.2"
          />
          <path
            d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
          />
        </svg>
        <!-- IDE-191: finished and failed while nobody looked. Shapes of their own, so that no two
             icons differ in color alone. -->
        <svg v-else-if="status.indicator === 'done'" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M3.5 8.5l3 3 6-6.5"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <svg v-else-if="status.indicator === 'error'" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M4 4l8 8M12 4l-8 8"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
          />
        </svg>
        <svg v-else viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 2.8v6.4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
          <circle cx="8" cy="12.8" r="1.4" fill="currentColor" />
        </svg>
        <span v-if="count !== null" class="count" aria-hidden="true">{{ count }}</span>
        <span class="visually-hidden">{{ description }}</span>
      </span>
    </button>
    <!-- The folder is the tooltip for the mouse, and the end of the description for the rest.
         Outside of the tab, so that it is not part of the tab's text. -->
    <span :id="rootId" class="visually-hidden">{{ project.root }}</span>
    <!-- For the mouse. The keyboard and screen readers close with Delete on the tab, because
         a tab list may only contain tabs. -->
    <button
      type="button"
      class="close"
      tabindex="-1"
      aria-hidden="true"
      :title="t('projects.tab.close', { name: project.name })"
      @mousedown.prevent
      @click="emit('close')"
    >
      ×
    </button>
  </div>
</template>

<style scoped>
/* Tabs shrink to their minimum first, then the strip scrolls. */
.tab {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  min-width: 112px;
  max-width: 220px;
  min-height: var(--project-tab-height);
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 8px 8px 0 0;
  color: var(--color-text-secondary);
  /* Holds the hidden text of the folder, so that it cannot widen the page. */
  position: relative;
}

.tab--active {
  background: var(--color-surface);
  border-color: var(--color-line);
  color: var(--color-text);
  font-weight: 600;
}

/* Room for the icon next to some of the name. */
.tab--with-indicator {
  min-width: 140px;
  max-width: 240px;
}

/* Parked and not in front: greyed out, by the muted text color and not by opacity, which would
   fall short of the contrast. The status keeps its color, so a waiting session shows. */
.tab--parked:not(.tab--active) .name,
.tab--parked:not(.tab--active) .close {
  color: var(--color-text-muted);
}

.tab--ghost {
  opacity: 0.25;
}

.select {
  display: flex;
  flex: 1;
  align-items: center;
  align-self: stretch;
  gap: var(--space-2);
  min-width: 0;
  padding: 0 var(--space-1) 0 var(--space-3);
  overflow: hidden;
  border-radius: var(--radius) 0 0;
  white-space: nowrap;
}

.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.indicator {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-width: 20px;
  min-height: 18px;
  padding: 0 var(--space-15);
  border-radius: var(--radius-large);
  font-size: var(--font-size-status);
  font-weight: 600;
  line-height: 1;
}

.indicator svg {
  flex: none;
  width: 12px;
  height: 12px;
}

.indicator--working {
  background: var(--color-working-surface);
  color: var(--color-working);
}

.indicator--waiting {
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

/* Teal, not the green of a session that works. */
.indicator--done {
  background: var(--color-success-surface);
  color: var(--color-success);
}

.indicator--error {
  background: var(--color-error-surface);
  color: var(--color-error);
}

/* A dot: a shape, which does not rely on its color alone, next to the name. */
.unsaved {
  position: relative;
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-accent);
}

.spin {
  transform-origin: 50% 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}

.close {
  flex: none;
  width: var(--control-height-s);
  height: var(--control-height-s);
  margin-right: var(--space-15);
  border-radius: var(--radius);
  color: var(--color-text-muted);
  font-weight: 400;
  line-height: 1;
}

.close:hover {
  background: var(--color-hover);
}

.select:focus-visible {
  outline-offset: var(--focus-offset-inset);
}
</style>
