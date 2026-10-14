<template>
  <!-- `3 subagents · 1 running · 1 failed`, each part in its own tone. -->
  <span class="inline-flex min-w-0 items-center gap-1.5 tabular-nums">
    <template v-if="parts.length">
      <template
        v-for="(part, i) in parts"
        :key="i"
      >
        <span
          v-if="i"
          aria-hidden="true"
          class="text-dimmed"
          >·</span
        >
        <span :class="part.tone && TONE_CLASS[part.tone]">{{ part.text }}</span>
      </template>
    </template>
    <span v-else>{{ fallback }}</span>
  </span>
</template>

<script setup lang="ts">
import type { WorkSummaryPart } from './runFormat'

withDefaults(
  defineProps<{
    parts: WorkSummaryPart[]
    /** Shown before anything has loaded. */
    fallback?: string
  }>(),
  { fallback: 'Subagents' }
)

const TONE_CLASS: Record<NonNullable<WorkSummaryPart['tone']>, string> = {
  running: 'text-primary',
  failed: 'text-error',
  muted: 'text-dimmed'
}
</script>
