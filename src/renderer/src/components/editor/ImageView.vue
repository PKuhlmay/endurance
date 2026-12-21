<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { announce } from '../../a11y/announcer'
import { imageName, infoLine } from '../../editor/image-info'
import { t } from '../../i18n'
import {
  clampScale,
  fitScale,
  maxScale,
  minScale,
  percentOf,
  scaleByWheel,
  zoomIn,
  zoomOut,
  type Size,
} from '../../editor/image-zoom'

/**
 * An image in the editor area: centered on a checkerboard, fitted into the area but never
 * enlarged beyond 100 %, with zoom and an info line (IDE-91). `url` is a `data:` URL.
 */
const props = defineProps<{
  /** The name of the file, for the name that a screen reader hears. */
  file: string
  url: string
  /** Size of the file in bytes. */
  bytes: number
  /** "PNG", "SVG", … */
  format: string
}>()

/** Room around the image inside the scroll area, in px. */
const padding = 16
/** What an SVG without a size of its own is laid out as. */
const unsized: Size = { width: 300, height: 150 }

const scroller = useTemplateRef<HTMLElement>('scroller')
/** The size of the decoded image; null until it is, and for an SVG without a size. */
const size = ref<Size | null>(null)
const failed = ref(false)
const viewport = ref<Size>({ width: 0, height: 0 })
/** `null`: the image is fitted into the area. */
const manual = ref<number | null>(null)

const layoutSize = computed(() => size.value ?? unsized)
const scale = computed(
  () =>
    manual.value ??
    fitScale(layoutSize.value, {
      width: viewport.value.width - 2 * padding,
      height: viewport.value.height - 2 * padding,
    }),
)
const imageStyle = computed(() => ({
  width: `${layoutSize.value.width * scale.value}px`,
  height: `${layoutSize.value.height * scale.value}px`,
  // Whole pixels stay sharp when zoomed in far.
  imageRendering: scale.value >= 2 ? ('pixelated' as const) : ('auto' as const),
}))

const info = computed(() => infoLine(size.value, props.bytes, props.format))
const name = computed(() => imageName(props.file, size.value))

watch(
  () => props.url,
  () => {
    failed.value = false
  },
)

function onError(): void {
  failed.value = true
  // The size of the picture before is not the size of this one.
  size.value = null
}

function onLoad(event: Event): void {
  if (!(event.target instanceof HTMLImageElement)) return
  const { naturalWidth, naturalHeight } = event.target
  size.value =
    naturalWidth > 0 && naturalHeight > 0 ? { width: naturalWidth, height: naturalHeight } : null
}

// --- Zoom -----------------------------------------------------------------------------

/**
 * Sets the zoom and keeps the point `anchor` (px from the top left of the area) where it is,
 * as far as the scroll range allows.
 */
async function zoomTo(next: number, anchor?: { x: number; y: number }): Promise<void> {
  const area = scroller.value
  if (!area) return
  const at = anchor ?? { x: area.clientWidth / 2, y: area.clientHeight / 2 }
  const ratioX = (area.scrollLeft + at.x) / Math.max(area.scrollWidth, 1)
  const ratioY = (area.scrollTop + at.y) / Math.max(area.scrollHeight, 1)
  manual.value = clampScale(next)
  await nextTick()
  area.scrollLeft = ratioX * area.scrollWidth - at.x
  area.scrollTop = ratioY * area.scrollHeight - at.y
}

const fit = (): void => {
  manual.value = null
}

const atMinimum = computed(() => scale.value <= minScale)
const atMaximum = computed(() => scale.value >= maxScale)

/**
 * A zoom button. The level is no live region (it would be read on every step of the wheel);
 * what a button does is said once, after it.
 */
async function zoomByButton(next: number | null): Promise<void> {
  if (next === null) fit()
  else await zoomTo(next)
  announce(percentOf(scale.value))
}

/** ⌘ and the wheel, and the pinch of a trackpad (which arrives as a wheel with ctrl). */
function onWheel(event: WheelEvent): void {
  if (!event.metaKey && !event.ctrlKey) return
  event.preventDefault()
  const area = scroller.value
  if (!area) return
  const box = area.getBoundingClientRect()
  void zoomTo(scaleByWheel(scale.value, event.deltaY), {
    x: event.clientX - box.left,
    y: event.clientY - box.top,
  })
}

// --- Moving a larger image ------------------------------------------------------------

const overflows = ref(false)
const panning = ref(false)
let grab: { x: number; y: number; left: number; top: number } | null = null

function measure(): void {
  const area = scroller.value
  if (!area) return
  viewport.value = { width: area.clientWidth, height: area.clientHeight }
  overflows.value = area.scrollWidth > area.clientWidth || area.scrollHeight > area.clientHeight
}

function onPointerDown(event: PointerEvent): void {
  const area = scroller.value
  if (!area || event.button !== 0 || !overflows.value) return
  grab = { x: event.clientX, y: event.clientY, left: area.scrollLeft, top: area.scrollTop }
  panning.value = true
  area.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  const area = scroller.value
  if (!area || !grab) return
  area.scrollLeft = grab.left - (event.clientX - grab.x)
  area.scrollTop = grab.top - (event.clientY - grab.y)
}

function onPointerEnd(): void {
  grab = null
  panning.value = false
}

let observer: ResizeObserver | undefined
onMounted(() => {
  measure()
  if (!scroller.value) return
  observer = new ResizeObserver(measure)
  observer.observe(scroller.value)
})
onBeforeUnmount(() => observer?.disconnect())
// The image changes the scroll range when it is laid out again.
watch([scale, size], () => void nextTick(measure))
</script>

<template>
  <div class="image-view" data-testid="image-view">
    <div
      ref="scroller"
      class="scroller"
      :class="{ 'scroller--pannable': overflows, 'scroller--panning': panning }"
      tabindex="0"
      role="region"
      :aria-label="name"
      @wheel="onWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerEnd"
      @pointercancel="onPointerEnd"
    >
      <div class="stage" :style="{ padding: `${padding}px` }">
        <p v-if="failed" class="failure" role="status">
          {{ t('editor.image.failed') }}
        </p>
        <img
          v-show="!failed"
          class="picture"
          :src="url"
          :alt="name"
          :style="imageStyle"
          draggable="false"
          @load="onLoad"
          @error="onError"
        />
      </div>
    </div>
    <div class="bar">
      <span class="info" data-testid="image-info">{{ info }}</span>
      <div class="zoom" role="group" :aria-label="t('editor.image.zoom')">
        <button
          type="button"
          class="button button--small"
          :title="t('editor.image.zoomOut')"
          :aria-label="t('editor.image.zoomOut')"
          :aria-disabled="atMinimum || undefined"
          @click="atMinimum || zoomByButton(zoomOut(scale))"
        >
          −
        </button>
        <span class="level" data-testid="image-zoom">{{ percentOf(scale) }}</span>
        <button
          type="button"
          class="button button--small"
          :title="t('editor.image.zoomIn')"
          :aria-label="t('editor.image.zoomIn')"
          :aria-disabled="atMaximum || undefined"
          @click="atMaximum || zoomByButton(zoomIn(scale))"
        >
          +
        </button>
        <button
          type="button"
          class="button button--small"
          :title="t('editor.image.fitHint')"
          :aria-pressed="manual === null"
          @click="zoomByButton(null)"
        >
          {{ t('editor.image.fit') }}
        </button>
        <button
          type="button"
          class="button button--small"
          :title="t('editor.image.originalHint')"
          :aria-pressed="manual === 1"
          @click="zoomByButton(1)"
        >
          {{ percentOf(1) }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.image-view {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--color-surface);
}

.scroller {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.scroller--pannable {
  cursor: grab;
}

.scroller--panning {
  cursor: grabbing;
}

.scroller:focus-visible {
  outline-offset: var(--focus-offset-inset);
}

/* At least as large as the area, so that a small image stays in its middle. */
.stage {
  display: grid;
  min-width: 100%;
  min-height: 100%;
  width: max-content;
  place-items: center;
}

.picture {
  display: block;
  max-width: none;
  background-color: var(--color-surface);
  /* A checkerboard behind the transparent parts: two tints of the text color on the surface. */
  background-image:
    conic-gradient(
      color-mix(in srgb, var(--color-text) 9%, var(--color-surface)) 25%,
      transparent 0 50%,
      color-mix(in srgb, var(--color-text) 9%, var(--color-surface)) 0 75%,
      transparent 0
    );
  background-size: 16px 16px;
  box-shadow: 0 0 0 1px var(--color-line);
}

.failure {
  margin: 0;
  color: var(--color-text-muted);
}

.bar {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-4);
  min-height: var(--control-height-l);
  padding: 0 var(--space-4);
  background: var(--color-ground);
  border-top: 1px solid var(--color-line);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

.zoom {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.level {
  min-width: 48px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
</style>
