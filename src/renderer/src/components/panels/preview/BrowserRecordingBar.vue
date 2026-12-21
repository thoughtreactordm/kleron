<template>
  <div
    class="shrink-0 flex flex-wrap items-center gap-2 px-2 py-1 border-b border-default bg-elevated dark:bg-neutral-950/40"
    data-testid="browser-recording-bar"
  >
    <template v-if="phase === 'selecting-region'">
      <div class="flex items-center gap-1.5 min-w-0">
        <UIcon
          name="i-tabler-crop"
          class="size-3.5 text-primary shrink-0"
        />
        <span class="type-micro text-default font-medium truncate">
          Drag a rectangle on the page to record a region
        </span>
        <UBadge
          :label="`${fps} Hz · max ${maxSeconds}s`"
          size="xs"
          color="neutral"
          variant="subtle"
          class="shrink-0 tabular-nums"
        />
      </div>

      <div class="ml-auto flex items-center gap-1 shrink-0">
        <UButton
          label="Record Viewport"
          icon="i-tabler-video"
          size="xs"
          variant="ghost"
          color="neutral"
          data-testid="recording-switch-viewport-btn"
          @click="emit('switch-to-viewport')"
        />
        <UButton
          label="Cancel"
          size="xs"
          variant="ghost"
          color="neutral"
          data-testid="recording-cancel-btn"
          @click="emit('cancel')"
        >
          <template #trailing>
            <UKbd
              value="Esc"
              size="sm"
            />
          </template>
        </UButton>
      </div>
    </template>

    <template v-else>
      <div class="flex items-center gap-2 min-w-0">
        <span
          class="size-2 rounded-full bg-error animate-pulse shrink-0"
          aria-hidden="true"
        />
        <span class="type-micro font-medium text-default shrink-0">
          {{ recordingLabel }}
        </span>
        <span
          class="type-micro font-mono tabular-nums text-muted shrink-0"
          data-testid="recording-elapsed"
        >
          {{ elapsedSec }}s / {{ maxSeconds }}s
        </span>
        <div
          class="h-1.5 w-24 rounded-full bg-accented/50 overflow-hidden shrink-0 hidden sm:block"
          aria-hidden="true"
        >
          <div
            class="h-full bg-error transition-[width] duration-150 ease-linear"
            :style="{ width: `${progressPercent}%` }"
          />
        </div>
        <UBadge
          :label="`${frameCount}f`"
          size="xs"
          color="neutral"
          variant="subtle"
          class="shrink-0 tabular-nums"
          data-testid="recording-frame-count"
        />
        <UBadge
          v-if="correlatedErrorCount > 0"
          :label="`${correlatedErrorCount} ${correlatedErrorCount === 1 ? 'error' : 'errors'}`"
          icon="i-tabler-alert-triangle"
          size="xs"
          color="error"
          variant="subtle"
          class="shrink-0 tabular-nums"
          data-testid="recording-error-count"
        />
      </div>

      <div class="ml-auto flex items-center gap-1 shrink-0">
        <UButton
          label="Stop & Scrub"
          icon="i-tabler-square"
          size="xs"
          color="error"
          variant="solid"
          data-testid="recording-stop-btn"
          @click="emit('stop')"
        />
        <UButton
          label="Cancel"
          size="xs"
          variant="ghost"
          color="neutral"
          data-testid="recording-cancel-btn"
          @click="emit('cancel')"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { BrowserAnnotationRect } from '@shared/preview/annotations'
import type { MicroRecordingFps, MicroRecordingScope } from '@shared/preview/recording'

const props = defineProps<{
  phase: 'selecting-region' | 'recording'
  scope: MicroRecordingScope | null
  fps: MicroRecordingFps
  maxSeconds: number
  cropRect: BrowserAnnotationRect | null
  frameCount: number
  elapsedMs: number
  correlatedErrorCount: number
}>()

const emit = defineEmits<{
  stop: []
  cancel: []
  'switch-to-viewport': []
}>()

const recordingLabel = computed(() => {
  if (props.scope === 'region' && props.cropRect) {
    return `Recording Region (${Math.round(props.cropRect.w)}×${Math.round(props.cropRect.h)})`
  }
  return props.scope === 'region' ? 'Recording Region' : 'Recording Viewport'
})

const elapsedSec = computed(() => (props.elapsedMs / 1000).toFixed(1))

const progressPercent = computed(() => {
  const capMs = Math.max(1000, props.maxSeconds * 1000)
  return Math.min(100, Math.max(0, (props.elapsedMs / capMs) * 100))
})
</script>
