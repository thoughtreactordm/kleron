<template>
  <div class="space-y-0.5">
    <p class="text-[10px] font-medium uppercase tracking-widest text-neutral-500 mb-1">
      Stack trace
    </p>
    <div
      class="bg-neutral-900 rounded p-2 font-mono text-[10px] leading-relaxed space-y-0.5 overflow-x-auto"
    >
      <div
        v-for="(frame, idx) in trace.callFrames"
        :key="idx"
        class="flex gap-2 text-neutral-400"
      >
        <span class="text-neutral-600 select-none shrink-0">{{ idx }}</span>
        <span class="text-neutral-300 shrink-0">{{ frame.functionName || '(anonymous)' }}</span>
        <span class="text-neutral-500 truncate">
          {{ shortUrl(frame.url) }}
          <span class="text-neutral-600">:{{ frame.lineNumber }}:{{ frame.columnNumber }}</span>
        </span>
      </div>
      <p
        v-if="trace.callFrames.length === 0"
        class="text-neutral-600 italic"
      >
        No frames available
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { CdpStackTrace } from '@shared/builder/insights'

defineProps<{ trace: CdpStackTrace }>()

function shortUrl(url: string): string {
  try {
    const u = new URL(url)
    return u.pathname
  } catch {
    return url.split('/').slice(-2).join('/')
  }
}
</script>
