<script setup lang="ts">
import { useId } from 'vue'
import type { ChartBox, ChartShape } from '../../usage/chart'

/**
 * A small chart as inline SVG: filled areas and lines in the colors of their tone. It is
 * stretched to the width of its container; the strokes keep their width. The bands of the memory
 * differ by a texture as well as by their color (IDE-176): a hatch for the windows and services,
 * dots for the programs. The legend in the popover has the same textures.
 */
defineProps<{
  box: ChartBox
  areas: ChartShape[]
  lines: ChartShape[]
  /** What the chart says, for those who do not see it. */
  label: string
}>()

const id = useId()
const textures: Partial<Record<ChartShape['tone'], string>> = {
  electron: `url(#${id}-hatch)`,
  programs: `url(#${id}-dots)`,
}
</script>

<template>
  <svg
    class="chart"
    role="img"
    :aria-label="label"
    :viewBox="`0 0 ${box.width} ${box.height}`"
    preserveAspectRatio="none"
  >
    <defs>
      <pattern
        :id="`${id}-hatch`"
        width="6"
        height="6"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="6" height="6" class="base-electron" />
        <path d="M0 0v6" class="mark" />
      </pattern>
      <pattern :id="`${id}-dots`" width="5" height="5" patternUnits="userSpaceOnUse">
        <rect width="5" height="5" class="base-programs" />
        <circle cx="2.5" cy="2.5" r="1.1" class="dot" />
      </pattern>
    </defs>
    <path
      v-for="(area, index) in areas"
      :key="`area-${index}`"
      :d="area.d"
      :class="['area', area.tone]"
      :style="textures[area.tone] ? { fill: textures[area.tone] } : undefined"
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
  fill: var(--color-chart-1);
}

/* The other two bands are painted with a texture (`fill` in the template). */
.base-electron {
  fill: var(--color-chart-2);
}

.base-programs {
  fill: var(--color-chart-3);
}

.mark {
  stroke: var(--color-surface);
  stroke-width: 2;
}

.dot {
  fill: var(--color-surface);
}

/* The CPU is one line over a faint fill. */
.area.cpu {
  fill: var(--color-chart-4);
  stroke: none;
}

.line.cpu {
  stroke: var(--color-accent);
}
</style>
