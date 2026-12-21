<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../i18n'
import { useLayoutStore, type PaneId } from '../../stores/layout'

/** The line beside a resizable pane. It is dragged, or moved with the arrow keys. */
const props = defineProps<{
  pane: PaneId
  label: string
  /** Id of the element that this line resizes. */
  controls: string
}>()

const step = 10
const largeStep = 50

// `growth`: whether the pane grows when the line moves right or down (1), or the other way.
const geometry = {
  left: { orientation: 'vertical', growth: 1 },
  right: { orientation: 'vertical', growth: -1 },
  bottom: { orientation: 'horizontal', growth: -1 },
} as const

const layout = useLayoutStore()
const orientation = computed(() => geometry[props.pane].orientation)

let drag: { pointerId: number; position: number; size: number } | null = null

const position = (event: PointerEvent): number =>
  orientation.value === 'vertical' ? event.clientX : event.clientY

function startDrag(event: PointerEvent): void {
  if (event.button !== 0) return
  // No text selection while dragging. This also suppresses the focus, hence the call, which
  // must not mark the line the way keyboard focus does.
  event.preventDefault()
  const line = event.currentTarget
  if (!(line instanceof HTMLElement)) return
  line.focus({ focusVisible: false })
  line.setPointerCapture(event.pointerId)
  drag = { pointerId: event.pointerId, position: position(event), size: layout.sizes[props.pane] }
}

function moveDrag(event: PointerEvent): void {
  if (drag === null || event.pointerId !== drag.pointerId) return
  const distance = position(event) - drag.position
  layout.resize(props.pane, drag.size + distance * geometry[props.pane].growth)
}

// The capture ends with the button release, and whenever the system takes the pointer away.
function endDrag(): void {
  drag = null
}

function onKeydown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const vertical = orientation.value === 'vertical'
  const distance = event.shiftKey ? largeStep : step
  const move = (direction: 1 | -1): number =>
    layout.sizes[props.pane] + direction * distance * geometry[props.pane].growth
  const targets: Partial<Record<string, number>> = {
    [vertical ? 'ArrowLeft' : 'ArrowUp']: move(-1),
    [vertical ? 'ArrowRight' : 'ArrowDown']: move(1),
    Home: layout.ranges[props.pane].min,
    End: layout.ranges[props.pane].max,
  }
  const target = targets[event.key]
  if (target === undefined) return
  event.preventDefault()
  layout.resize(props.pane, target)
}
</script>

<template>
  <div
    class="line"
    :class="`line--${orientation}`"
    role="separator"
    tabindex="0"
    :aria-label="label"
    :aria-orientation="orientation"
    :aria-controls="controls"
    :aria-valuenow="layout.sizes[pane]"
    :aria-valuetext="t('layout.separator.size', { size: layout.sizes[pane] })"
    :aria-valuemin="layout.ranges[pane].min"
    :aria-valuemax="layout.ranges[pane].max"
    @pointerdown="startDrag"
    @pointermove="moveDrag"
    @lostpointercapture="endDrag"
    @keydown="onKeydown"
  />
</template>

<style scoped>
/* 1 px, as in stores/layout.ts. */
.line {
  position: relative;
  z-index: var(--z-raised);
  flex: 0 0 1px;
  background: var(--color-line);
  outline: none;
  touch-action: none;
}

/* A wider area to grab than the line itself. */
.line::before {
  position: absolute;
  content: '';
}

.line--vertical {
  cursor: col-resize;
}

.line--vertical::before {
  inset: 0 -3px;
}

.line--horizontal {
  cursor: row-resize;
}

.line--horizontal::before {
  inset: -3px 0;
}

.line:hover,
.line:active,
.line:focus-visible {
  background: var(--color-accent);
}

/* Thicker for the keyboard, without moving anything. */
.line:focus-visible {
  box-shadow: 0 0 0 1px var(--color-accent);
}

/* The system takes the background and the shadow: the line is drawn in its text color, and the
   focus is an outline (IDE-164). */
@media (forced-colors: active) {
  .line {
    forced-color-adjust: none;
    background: CanvasText;
  }

  .line:hover,
  .line:active {
    background: Highlight;
  }

  .line:focus-visible {
    background: Highlight;
    outline: 2px solid Highlight;
  }
}
</style>
