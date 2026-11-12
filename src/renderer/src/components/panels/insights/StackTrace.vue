<template>
  <div class="space-y-0.5">
    <p class="type-section-label text-muted mb-1">Stack trace</p>
    <div
      class="bg-muted rounded-md p-2 font-mono type-micro leading-relaxed space-y-0.5 overflow-x-auto"
    >
      <div
        v-for="(frame, idx) in trace.callFrames"
        :key="idx"
        class="flex gap-2 text-muted"
      >
        <span class="text-dimmed select-none shrink-0">{{ idx }}</span>
        <span class="text-toned shrink-0">{{ frame.functionName || '(anonymous)' }}</span>
        <span class="text-muted truncate">
          {{ shortPath(frame.url, Infinity) }}
          <span class="text-dimmed">:{{ frame.lineNumber }}:{{ frame.columnNumber }}</span>
        </span>
      </div>
      <p
        v-if="trace.callFrames.length === 0"
        class="text-dimmed italic"
      >
        No frames available
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { CdpStackTrace } from '@shared/preview/insights'
import { shortPath } from './insightFormat'

defineProps<{ trace: CdpStackTrace }>()
</script>
