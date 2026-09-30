<template>
  <svg
    :width="width"
    :height="rows.length * rowHeight"
    class="block"
    aria-hidden="true"
  >
    <path
      v-for="(stroke, i) in strokes"
      :key="i"
      :d="stroke.d"
      :stroke="stroke.color"
      stroke-width="1.5"
      stroke-linecap="round"
      fill="none"
    />
    <circle
      v-for="dot in dots"
      :key="dot.hash"
      :cx="dot.x"
      :cy="dot.y"
      :r="dot.r"
      :fill="dot.fill"
      :stroke="dot.stroke"
      :stroke-width="dot.strokeWidth"
    />
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { LaidOutCommit } from '@shared/gitGraph'
import { graphSegments } from '@renderer/utils/computeLanes'

const props = defineProps<{
  rows: LaidOutCommit[]
  rowHeight: number
  laneWidth: number
  width: number
}>()

function laneX(lane: number): number {
  return lane * props.laneWidth + props.laneWidth / 2
}

function rowY(row: number): number {
  return row * props.rowHeight + props.rowHeight / 2
}

// Every stroke runs from one row's centre to the next's, so a lane change bends
// inside a single row and a distant parent is reached down its own lane.
const strokes = computed(() =>
  graphSegments(props.rows).map((s) => {
    const x1 = laneX(s.fromLane)
    const x2 = laneX(s.toLane)
    const y1 = rowY(s.row)
    const y2 = y1 + props.rowHeight
    if (x1 === x2) return { d: `M ${x1} ${y1} V ${y2}`, color: s.color }
    const ym = (y1 + y2) / 2
    return { d: `M ${x1} ${y1} C ${x1} ${ym}, ${x2} ${ym}, ${x2} ${y2}`, color: s.color }
  })
)

const dots = computed(() =>
  props.rows.map((c, row) => {
    // HEAD is a ring so the checked-out commit reads at a glance.
    const isHead = c.refs.some((r) => r.type === 'head')
    return {
      hash: c.hash,
      x: laneX(c.lane),
      y: rowY(row),
      r: isHead ? 5 : c.parents.length > 1 ? 3.5 : 4,
      fill: isHead ? 'var(--ui-bg)' : c.color,
      stroke: isHead ? c.color : 'var(--ui-bg)',
      strokeWidth: isHead ? 2 : 1.5
    }
  })
)
</script>
