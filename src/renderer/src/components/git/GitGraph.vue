<template>
  <svg
    :width="svgWidth"
    :height="svgHeight"
    :viewBox="`0 0 ${svgWidth} ${svgHeight}`"
    shape-rendering="geometricPrecision"
    class="git-graph block"
    :data-hovered-lane="hoveredLane ?? undefined"
  >
    <g
      v-for="group in laneGroups"
      :key="group.key"
      :data-lane="group.lane"
      :stroke="group.color"
      :fill="group.color"
      :style="{ color: `color-mix(in srgb, ${group.color} 60%, black)` }"
      :class="{
        'git-graph-lane--active': hoveredLane !== null && group.lane === hoveredLane,
        'git-graph-lane--dim': hoveredLane !== null && group.lane !== hoveredLane
      }"
    >
      <line
        v-for="(seg, idx) in group.passThroughs"
        :key="'pt-' + idx"
        :x1="seg.x"
        :y1="seg.y1"
        :x2="seg.x"
        :y2="seg.y2"
        :stroke-width="1.5"
        fill="none"
      />
      <path
        v-for="(edge, idx) in group.edges"
        :key="'e-' + idx"
        :d="edge.d"
        :stroke-width="1.5"
        fill="none"
      />
      <circle
        v-for="(dot, idx) in group.dots"
        :key="'d-' + idx"
        :cx="dot.cx"
        :cy="dot.cy"
        :r="dotRadius"
        :stroke="dotStroke"
        :stroke-width="1.5"
      />
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { LaidOutCommit } from '@shared/gitGraph'

interface Props {
  commits: LaidOutCommit[]
  rowHeight?: number
  laneWidth?: number
  dotRadius?: number
  maxLanes?: number
  dotStroke?: string
  hoveredLane?: number | null
}

const props = withDefaults(defineProps<Props>(), {
  rowHeight: 24,
  laneWidth: 14,
  dotRadius: 4,
  maxLanes: 8,
  dotStroke: 'var(--ui-bg)',
  hoveredLane: null
})

interface PassThroughSeg {
  x: number
  y1: number
  y2: number
}

interface EdgeSeg {
  d: string
}

interface Dot {
  cx: number
  cy: number
}

interface LaneGroup {
  key: string
  lane: number
  color: string
  dots: Dot[]
  edges: EdgeSeg[]
  passThroughs: PassThroughSeg[]
}

const observedLanes = computed(() => {
  let max = 0
  for (const c of props.commits) {
    if (c.lane + 1 > max) max = c.lane + 1
    for (const k of c.parentLanes) if (k + 1 > max) max = k + 1
    for (const k of c.passThroughLanes) if (k + 1 > max) max = k + 1
  }
  return max
})

const svgWidth = computed(() => {
  const lanes = Math.max(observedLanes.value, 1)
  return Math.min(lanes, props.maxLanes) * props.laneWidth + 8
})
const svgHeight = computed(() => Math.max(1, props.commits.length * props.rowHeight))

const hashToRow = computed(() => {
  const map = new Map<string, number>()
  props.commits.forEach((c, idx) => map.set(c.hash, idx))
  return map
})

function laneX(lane: number): number {
  return lane * props.laneWidth + props.laneWidth / 2
}

function rowY(row: number): number {
  return row * props.rowHeight + props.rowHeight / 2
}

function buildEdgePath(fromLane: number, fromRow: number, toLane: number, toRow: number): string {
  const x1 = laneX(fromLane)
  const y1 = rowY(fromRow)
  const x2 = laneX(toLane)
  const y2 = rowY(toRow)
  if (fromLane === toLane) {
    return `M ${x1} ${y1} L ${x2} ${y2}`
  }
  const cy1 = y1 + props.rowHeight / 2
  const cy2 = y2 - props.rowHeight / 2
  return `M ${x1} ${y1} C ${x1} ${cy1}, ${x2} ${cy2}, ${x2} ${y2}`
}

// For a pass-through at (row, lane), look ahead for the next commit on the
// same lane — that commit is the tip of the segment containing this pass and
// its color is the segment's color. Falls back to the current commit's color
// when the segment runs past the visible window.
function passThroughColor(row: number, lane: number): string {
  const commits = props.commits
  for (let r = row + 1; r < commits.length; r++) {
    if (commits[r].lane === lane) return commits[r].color
  }
  return commits[row]?.color || 'currentColor'
}

const laneGroups = computed<LaneGroup[]>(() => {
  const rows = hashToRow.value
  const lastRow = props.commits.length - 1
  // Key groups by `${lane}|${color}` so multi-segment lanes (same index reused
  // with a different color) render correctly.
  const buckets = new Map<string, LaneGroup>()

  function bucket(lane: number, color: string): LaneGroup {
    const key = `${lane}|${color}`
    let g = buckets.get(key)
    if (!g) {
      g = { key, lane, color, dots: [], edges: [], passThroughs: [] }
      buckets.set(key, g)
    }
    return g
  }

  props.commits.forEach((c, row) => {
    const color = c.color || 'currentColor'

    // Dot — owned by C's lane.
    bucket(c.lane, color).dots.push({ cx: laneX(c.lane), cy: rowY(row) })

    // Edges — each edge belongs to the parent's lane (the lane it travels
    // into), coloured by that lane's segment color.
    for (let p = 0; p < c.parents.length; p++) {
      const parentHash = c.parents[p]
      const parentLane = c.parentLanes[p]
      if (parentLane === undefined) continue
      const parentRow = rows.get(parentHash)
      let edgeColor: string
      let toRow: number
      if (parentRow === undefined) {
        toRow = lastRow + 1
        edgeColor = passThroughColor(row, parentLane)
      } else {
        toRow = parentRow
        edgeColor = props.commits[parentRow].color || color
      }
      bucket(parentLane, edgeColor).edges.push({
        d: buildEdgePath(c.lane, row, parentLane, toRow)
      })
    }

    // Pass-throughs — belong to the lane they sit in, coloured by that lane's
    // continuing segment.
    for (const laneIdx of c.passThroughLanes) {
      const pcolor = passThroughColor(row, laneIdx)
      bucket(laneIdx, pcolor).passThroughs.push({
        x: laneX(laneIdx),
        y1: row * props.rowHeight,
        y2: (row + 1) * props.rowHeight
      })
    }
  })

  return Array.from(buckets.values())
})
</script>

<style scoped>
.git-graph-lane--dim {
  opacity: 0.25;
  transition: opacity 120ms;
}
.git-graph-lane--active {
  filter: drop-shadow(0 0 3px currentColor);
  transition: filter 120ms;
}
</style>
