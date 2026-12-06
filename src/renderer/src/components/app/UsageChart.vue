<script setup lang="ts">
import type { ChartBox, ChartShape } from '../../usage/chart'

/**
 * A small chart as inline SVG: filled areas and lines in the colors of their tone. It is
 * stretched to the width of its container; the strokes keep their width.
 */
defineProps<{
  box: ChartBox
  areas: ChartShape[]
  lines: ChartShape[]
  /** What the chart says, for those who do not see it. */
  label: string
}>()
</script>

<template>
  <svg
    class="chart"
    role="img"
    :aria-label="label"
    :viewBox="`0 0 ${box.width} ${box.height}`"
    preserveAspectRatio="none"
  >
    <path
      v-for="(area, index) in areas"
      :key="`area-${index}`"
      :d="area.d"
      :class="['area', area.tone]"
    />
    <path
      v-for="(line, index) in lines"
      :key="`line-${index}`"
      :d="line.d"
      :class="['line', line.tone]"
    />
  </svg>
</template>

<style scoped>
.chart {
  display: block;
  width: 100%;
  height: 64px;
  overflow: visible;
  background: var(--color-sidebar);
  border-bottom: 1px solid var(--color-line-strong);
}

/* Stacked areas are told apart by a line of the surface color between them. */
.area {
  stroke: var(--color-surface);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}

.line {
  fill: none;
  stroke-linejoin: round;
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}

.area.main {
  fill: var(--color-avatar-4);
}

.area.electron {
  fill: var(--color-avatar-2);
}

.area.programs {
  fill: var(--color-accent);
}

/* The CPU is one line over a faint fill. */
.area.cpu {
  fill: var(--color-selection);
  stroke: none;
}

.line.cpu {
  stroke: var(--color-accent);
}
</style>
