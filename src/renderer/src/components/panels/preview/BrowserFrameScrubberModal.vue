<template>
  <UModal
    :open="isOpen"
    title="Review Micro-Recording"
    description="Scrub frames, pin annotated keyframes, and inspect correlated Insights events."
    :ui="{ content: 'sm:max-w-4xl' }"
    @update:open="onModalOpenChange"
  >
    <template #body>
      <div
        v-if="clip && currentFrame"
        class="space-y-3"
        data-testid="micro-recording-scrubber"
      >
        <!-- Header metadata badges -->
        <div class="flex flex-wrap items-center gap-1.5">
          <UBadge
            :label="scopeBadgeLabel"
            :icon="clip.scope === 'region' ? 'i-lucide-crop' : 'i-lucide-monitor'"
            size="xs"
            color="primary"
            variant="subtle"
          />
          <UBadge
            :label="`${durationLabel}s · ${clip.frames.length} frames @ ${clip.fps} Hz`"
            size="xs"
            color="neutral"
            variant="subtle"
            class="tabular-nums"
          />
          <UBadge
            :label="`${clip.correlatedEvents.length} correlated ${clip.correlatedEvents.length === 1 ? 'event' : 'events'}`"
            :icon="
              clip.correlatedEvents.length > 0 ? 'i-lucide-triangle-alert' : 'i-lucide-activity'
            "
            size="xs"
            :color="clip.correlatedEvents.length > 0 ? 'error' : 'neutral'"
            variant="subtle"
            class="tabular-nums"
          />
        </div>

        <!-- Preview stage (single frame or rendered contact sheet preview) -->
        <div
          v-if="sheetPreviewUri"
          class="rounded-md border border-default bg-elevated/40 overflow-hidden"
          data-testid="scrubber-sheet-preview"
        >
          <div
            class="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-default bg-elevated/70"
          >
            <div class="flex items-center gap-1.5 min-w-0">
              <UBadge
                label="Contact Sheet Preview"
                icon="i-lucide-layout-grid"
                size="xs"
                color="primary"
                variant="subtle"
              />
              <span class="type-micro text-muted tabular-nums truncate">
                {{ sampledIndices.length }} frames
              </span>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <UButton
                :label="sheetPreviewZoomed ? 'Fit' : 'Actual Size (1:1)'"
                :icon="sheetPreviewZoomed ? 'i-lucide-zoom-out' : 'i-lucide-zoom-in'"
                size="xs"
                color="neutral"
                variant="ghost"
                data-testid="scrubber-sheet-zoom-toggle"
                @click="sheetPreviewZoomed = !sheetPreviewZoomed"
              />
              <UButton
                label="Back to Scrubber"
                icon="i-lucide-arrow-left"
                size="xs"
                color="neutral"
                variant="outline"
                data-testid="scrubber-sheet-back-btn"
                @click="sheetPreviewUri = null"
              />
            </div>
          </div>
          <div class="max-h-[48vh] overflow-auto p-2 flex items-start justify-center">
            <img
              :src="sheetPreviewUri"
              alt="Rendered motion contact sheet preview"
              :class="
                sheetPreviewZoomed
                  ? 'max-w-none block select-none rounded border border-default'
                  : 'max-h-[44vh] w-full object-contain block select-none rounded border border-default'
              "
            />
          </div>
        </div>
        <div
          v-else
          class="relative rounded-md border border-default bg-elevated/40 overflow-hidden flex items-center justify-center min-h-48"
        >
          <img
            :src="activeFrameSrc"
            :alt="`Recorded frame ${currentIndex + 1} at ${currentFrame.timestampMs}ms`"
            class="max-h-[42vh] w-full object-contain select-none"
          />
          <div
            class="absolute top-2 left-2 flex items-center gap-1.5 px-2 py-0.5 rounded bg-inverted/80 text-inverted type-micro font-mono tabular-nums backdrop-blur-xs"
          >
            <span>Frame {{ currentIndex + 1 }} / {{ clip.frames.length }}</span>
            <span class="opacity-70">·</span>
            <span>+{{ currentFrame.timestampMs }}ms</span>
          </div>
          <UBadge
            v-if="isCurrentFramePinned"
            label="Pinned"
            icon="i-lucide-pin"
            size="xs"
            color="primary"
            variant="solid"
            class="absolute top-2 right-2"
          />
        </div>

        <!-- Transport & scrubber slider -->
        <div class="space-y-1.5">
          <div class="flex items-center gap-2">
            <UButton
              :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'"
              :aria-label="playing ? 'Pause playback' : 'Play recording'"
              size="xs"
              color="neutral"
              variant="outline"
              data-testid="scrubber-play-toggle"
              @click="togglePlay"
            />
            <IconButton
              label="Previous frame"
              icon="i-lucide-chevron-left"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="currentIndex <= 0"
              @click="stepFrame(-1)"
            />
            <div class="flex-1 min-w-0 px-1">
              <USlider
                v-model="currentIndex"
                :min="0"
                :max="maxFrameIndex"
                :step="1"
                size="sm"
                aria-label="Frame scrubber"
                data-testid="scrubber-slider"
              />
              <!-- Marker rail for pinned keyframes & correlated events -->
              <div
                v-if="clip.frames.length > 1 && (pinnedList.length > 0 || eventMarkers.length > 0)"
                class="relative h-3 mt-0.5"
                aria-hidden="true"
              >
                <UTooltip
                  v-for="pin in pinnedList"
                  :key="`pin-${pin.frameIndex}`"
                  :text="`Pinned #${pin.frameIndex + 1}: ${pin.caption || 'Keyframe'}`"
                >
                  <button
                    type="button"
                    class="absolute top-1 -translate-x-1/2 size-2 rounded-full bg-primary ring-1 ring-default cursor-pointer hover:scale-125 transition-transform"
                    :style="{ left: `${framePercent(pin.frameIndex)}%` }"
                    @click="jumpToFrame(pin.frameIndex)"
                  />
                </UTooltip>
                <UTooltip
                  v-for="(marker, idx) in eventMarkers"
                  :key="`ev-${idx}`"
                  :text="`[${marker.source}] +${marker.timestampMs}ms: ${marker.summary}`"
                >
                  <button
                    type="button"
                    class="absolute top-1 -translate-x-1/2 w-1.5 h-2 rounded-xs bg-error cursor-pointer hover:scale-125 transition-transform"
                    :style="{ left: `${framePercent(marker.frameIndex)}%` }"
                    @click="jumpToFrame(marker.frameIndex)"
                  />
                </UTooltip>
              </div>
            </div>
            <IconButton
              label="Next frame"
              icon="i-lucide-chevron-right"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="currentIndex >= maxFrameIndex"
              @click="stepFrame(1)"
            />
            <div
              v-if="clip.frames.length > 1"
              class="flex items-center gap-0.5 pl-1 border-l border-default shrink-0"
            >
              <UButton
                label="In"
                size="xs"
                variant="ghost"
                :color="isTrimmed ? 'primary' : 'neutral'"
                :title="`Set trim start to frame #${currentIndex + 1}`"
                data-testid="scrubber-set-in"
                @click="setRangeStart"
              />
              <UButton
                label="Out"
                size="xs"
                variant="ghost"
                :color="isTrimmed ? 'primary' : 'neutral'"
                :title="`Set trim end to frame #${currentIndex + 1}`"
                data-testid="scrubber-set-out"
                @click="setRangeEnd"
              />
              <UButton
                v-if="isTrimmed"
                label="Reset"
                size="xs"
                variant="ghost"
                color="neutral"
                data-testid="scrubber-reset-trim"
                @click="resetTrim"
              />
            </div>
          </div>

          <!-- Filmstrip thumbnails -->
          <div
            ref="filmstripRef"
            class="flex items-center gap-1 overflow-x-auto pb-1 pt-0.5"
            aria-label="Recorded frames filmstrip"
          >
            <button
              v-for="frame in clip.frames"
              :key="frame.frameIndex"
              :data-frame-index="frame.frameIndex"
              type="button"
              class="relative shrink-0 rounded border overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              :class="[
                frame.frameIndex === currentIndex
                  ? 'border-primary ring-2 ring-primary/40'
                  : isOutsideRange(frame.frameIndex)
                    ? 'border-default opacity-35 hover:opacity-75'
                    : 'border-default opacity-80 hover:opacity-100'
              ]"
              :aria-label="`Jump to frame ${frame.frameIndex + 1} at ${frame.timestampMs}ms`"
              @click="jumpToFrame(frame.frameIndex)"
            >
              <img
                :src="frame.thumbDataUri"
                :alt="`Frame ${frame.frameIndex + 1}`"
                class="h-11 w-16 object-cover block"
              />
              <span
                v-if="exportMode === 'contact-sheet' && sampledFrameSet.has(frame.frameIndex)"
                class="absolute top-0.5 left-0.5 size-1.5 rounded-xs bg-primary/90 ring-1 ring-default"
              />
              <span
                v-if="pinnedMap.has(frame.frameIndex)"
                class="absolute top-0.5 right-0.5 size-2 rounded-full bg-primary ring-1 ring-default"
              />
              <span
                v-if="eventFrameSet.has(frame.frameIndex)"
                class="absolute bottom-0.5 right-0.5 size-2 rounded-full bg-error ring-1 ring-default"
              />
            </button>
          </div>
        </div>

        <!-- Pin frame + note row -->
        <div class="flex items-center gap-1.5">
          <UInput
            v-model="frameNoteInput"
            size="sm"
            class="flex-1 min-w-0"
            :placeholder="`Annotate frame #${currentIndex + 1} (Enter to pin)…`"
            data-testid="scrubber-frame-note"
            @keydown.enter.prevent="pinCurrentFrame"
          />
          <UButton
            :label="isCurrentFramePinned ? 'Update note' : 'Pin frame + note'"
            icon="i-lucide-pin"
            size="sm"
            color="primary"
            variant="soft"
            data-testid="scrubber-pin-btn"
            @click="pinCurrentFrame"
          />
          <UButton
            v-if="isCurrentFramePinned"
            label="Unpin"
            size="sm"
            color="neutral"
            variant="ghost"
            @click="unpinFrame(currentIndex)"
          />
        </div>

        <!-- Pinned keyframes + correlated Insights timeline -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div class="space-y-2 rounded-md border border-default p-2.5 bg-elevated/30">
            <div class="flex items-center justify-between gap-2">
              <span class="type-micro font-medium text-default">Pinned Keyframes</span>
              <UBadge
                :label="
                  pinnedList.length > 0 ? `${pinnedList.length} pinned` : 'Auto start/mid/end'
                "
                size="xs"
                :color="pinnedList.length > 0 ? 'primary' : 'neutral'"
                variant="subtle"
                class="tabular-nums"
              />
            </div>

            <div
              v-if="pinnedList.length === 0"
              class="type-micro text-muted py-1"
            >
              {{
                exportMode === 'contact-sheet'
                  ? 'No close-ups pinned. Export packs the contact sheet grid into one compact image.'
                  : 'No frames pinned yet. Leave empty to auto-sample Start, Middle, and End keyframes.'
              }}
            </div>
            <div
              v-else
              class="space-y-1 max-h-28 overflow-y-auto"
            >
              <div
                v-for="pin in pinnedList"
                :key="pin.frameIndex"
                class="flex items-center gap-1 rounded px-1.5 py-0.5 bg-default border border-default hover:border-primary/50 transition-colors"
              >
                <button
                  type="button"
                  class="flex items-center gap-1.5 flex-1 min-w-0 text-left py-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
                  @click="jumpToFrame(pin.frameIndex)"
                >
                  <UBadge
                    :label="`#${pin.frameIndex + 1}`"
                    size="xs"
                    color="primary"
                    variant="subtle"
                    class="shrink-0 tabular-nums"
                  />
                  <span class="type-micro text-muted font-mono tabular-nums shrink-0">
                    +{{ clip.frames[pin.frameIndex]?.timestampMs ?? 0 }}ms
                  </span>
                  <span class="type-micro text-default truncate flex-1 min-w-0">
                    {{ pin.caption }}
                  </span>
                </button>
                <IconButton
                  label="Remove pinned keyframe"
                  icon="i-lucide-x"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  @click="unpinFrame(pin.frameIndex)"
                />
              </div>
            </div>

            <UTextarea
              v-model="clipNote"
              size="xs"
              placeholder="Overall clip note (optional)…"
              aria-label="Overall recording note"
              autoresize
              :rows="2"
              :maxrows="4"
              class="w-full"
              data-testid="scrubber-clip-note"
            />
          </div>

          <div class="space-y-2 rounded-md border border-default p-2.5 bg-elevated/30">
            <div class="flex items-center justify-between gap-2">
              <span class="type-micro font-medium text-default">Correlated Insights Timeline</span>
              <span class="type-micro text-muted tabular-nums">
                {{ clip.correlatedEvents.length }}
              </span>
            </div>

            <div
              v-if="clip.correlatedEvents.length === 0"
              class="type-micro text-muted py-2"
            >
              No console errors or failed network requests during this clip.
            </div>
            <div
              v-else
              class="space-y-1 max-h-40 overflow-y-auto"
            >
              <button
                v-for="(ev, idx) in clip.correlatedEvents"
                :key="idx"
                type="button"
                class="w-full flex items-start gap-1.5 rounded px-1.5 py-1 bg-default border border-default hover:border-error/50 transition-colors text-left"
                @click="jumpToTimestamp(ev.timestampMs)"
              >
                <UBadge
                  :label="ev.source"
                  size="xs"
                  :color="ev.source === 'network' ? 'warning' : 'error'"
                  variant="subtle"
                  class="shrink-0 mt-0.5"
                />
                <span class="type-micro font-mono text-muted tabular-nums shrink-0 mt-0.5">
                  +{{ ev.timestampMs }}ms
                </span>
                <span class="type-micro text-default break-words flex-1 min-w-0">
                  {{ ev.summary }}
                </span>
              </button>
            </div>
          </div>
        </div>
        <!-- Export mode & contact sheet density controls -->
        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-default px-2.5 py-1.5 bg-elevated/30"
        >
          <div class="flex flex-wrap items-center gap-2">
            <UFieldGroup size="xs">
              <UButton
                label="Contact Sheet"
                icon="i-lucide-layout-grid"
                :color="exportMode === 'contact-sheet' ? 'primary' : 'neutral'"
                :variant="exportMode === 'contact-sheet' ? 'soft' : 'outline'"
                :aria-pressed="exportMode === 'contact-sheet'"
                data-testid="scrubber-mode-sheet"
                @click="exportMode = 'contact-sheet'"
              />
              <UButton
                label="Keyframes Only"
                icon="i-lucide-pin"
                :color="exportMode === 'keyframes' ? 'primary' : 'neutral'"
                :variant="exportMode === 'keyframes' ? 'soft' : 'outline'"
                :aria-pressed="exportMode === 'keyframes'"
                data-testid="scrubber-mode-keyframes"
                @click="exportMode = 'keyframes'"
              />
            </UFieldGroup>

            <UFieldGroup
              v-if="exportMode === 'contact-sheet'"
              size="xs"
            >
              <UButton
                v-for="countOption in MICRO_RECORDING_CONTACT_SHEET_COUNTS"
                :key="countOption"
                :label="String(countOption)"
                :color="sheetDensity === countOption ? 'primary' : 'neutral'"
                :variant="sheetDensity === countOption ? 'soft' : 'outline'"
                :aria-pressed="sheetDensity === countOption"
                class="tabular-nums"
                :data-testid="`scrubber-density-${countOption}`"
                @click="sheetDensity = countOption"
              />
            </UFieldGroup>

            <UButton
              v-if="exportMode === 'contact-sheet'"
              :label="sheetPreviewUri ? 'Refresh Preview' : 'Preview Sheet'"
              icon="i-lucide-eye"
              size="xs"
              color="neutral"
              variant="soft"
              :loading="buildingSheet"
              :disabled="!clip || clip.frames.length === 0 || buildingSheet"
              data-testid="scrubber-preview-sheet-btn"
              @click="handlePreviewSheet"
            />
          </div>

          <span class="type-micro text-muted tabular-nums">
            {{ exportSummaryLabel }}
          </span>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-between gap-2 w-full">
        <UButton
          label="Discard"
          icon="i-lucide-trash-2"
          color="neutral"
          variant="ghost"
          data-testid="scrubber-discard-btn"
          @click="handleDiscard"
        />
        <UButton
          :label="commitButtonLabel"
          icon="i-lucide-clipboard-plus"
          color="primary"
          variant="solid"
          :loading="committing || buildingSheet"
          :disabled="!clip || clip.frames.length === 0 || committing || buildingSheet"
          data-testid="scrubber-commit-btn"
          @click="handleCommit"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { currentTheme } from '@renderer/composables/useThemeSync'
import { renderRecordingContactSheet } from '@renderer/utils/contactSheet'
import { notifyError } from '@renderer/utils/notifyError'
import { buildAnnotationOverlayTheme } from '@shared/preview/annotationTheme'
import {
  MICRO_RECORDING_CONTACT_SHEET_COUNTS,
  findNearestFrameIndex,
  sampleRecordingRange,
  selectRecordingKeyframes,
  type MicroRecordingClip,
  type MicroRecordingContactSheetCount,
  type MicroRecordingContactSheetInput,
  type MicroRecordingExportMode,
  type MicroRecordingKeyframeInput
} from '@shared/preview/recording'

const FRAME_CACHE_LIMIT = 40

const props = withDefaults(
  defineProps<{
    clip: MicroRecordingClip | null
    committing?: boolean
  }>(),
  {
    committing: false
  }
)

const emit = defineEmits<{
  commit: [
    payload: {
      keyframes: MicroRecordingKeyframeInput[]
      note: string
      contactSheet?: MicroRecordingContactSheetInput
    }
  ]
  discard: []
}>()

const currentIndex = ref(0)
const rangeStart = ref(0)
const rangeEnd = ref(0)
const exportMode = ref<MicroRecordingExportMode>('contact-sheet')
const sheetDensity = ref<MicroRecordingContactSheetCount>(9)
const buildingSheet = ref(false)
const sheetPreviewUri = ref<string | null>(null)
const sheetPreviewZoomed = ref(false)
const cachedSheetPreview = ref<MicroRecordingContactSheetInput | null>(null)
const playing = ref(false)
const frameNoteInput = ref('')
const clipNote = ref('')
const pinnedMap = ref(new Map<number, string>())
const frameCache = ref(new Map<number, string>())
const filmstripRef = ref<HTMLElement | null>(null)
const pendingFetches = new Set<number>()

let playTimer: ReturnType<typeof setInterval> | null = null
let activeClipId: string | null = null

const isOpen = computed(() => props.clip !== null)
const maxFrameIndex = computed(() => Math.max(0, (props.clip?.frames.length ?? 1) - 1))
const currentFrame = computed(() => props.clip?.frames[currentIndex.value] ?? null)
const isTrimmed = computed(() => rangeStart.value > 0 || rangeEnd.value < maxFrameIndex.value)

const sampledIndices = computed(() => {
  const count = props.clip?.frames.length ?? 0
  if (count === 0) return []
  return sampleRecordingRange(count, rangeStart.value, rangeEnd.value, sheetDensity.value)
})

const sampledFrameSet = computed(() => new Set(sampledIndices.value))

const exportSummaryLabel = computed(() => {
  if (!props.clip || props.clip.frames.length === 0) return ''
  if (exportMode.value === 'contact-sheet') {
    const indices = sampledIndices.value
    const startSec = ((props.clip.frames[indices[0]]?.timestampMs ?? 0) / 1000).toFixed(1)
    const endSec = (
      (props.clip.frames[indices[indices.length - 1]]?.timestampMs ?? 0) / 1000
    ).toFixed(1)
    const base = `1 storyboard grid (${indices.length} frames, ${startSec}s–${endSec}s)`
    if (pinnedList.value.length > 0) {
      return `${base} + ${pinnedList.value.length} pinned`
    }
    return base
  }
  if (pinnedList.value.length > 0) {
    return `${pinnedList.value.length} pinned full-res ${pinnedList.value.length === 1 ? 'frame' : 'frames'}`
  }
  const autoCount = selectRecordingKeyframes(props.clip.frames.length, []).length
  return `${autoCount} auto-sampled ${autoCount === 1 ? 'frame' : 'frames'} (Start / Mid / End)`
})

const scopeBadgeLabel = computed(() => {
  if (!props.clip) return ''
  if (props.clip.scope === 'region' && props.clip.cropRect) {
    return `Region ${Math.round(props.clip.cropRect.w)}×${Math.round(props.clip.cropRect.h)}`
  }
  return props.clip.scope === 'region' ? 'Region' : 'Viewport'
})

const durationLabel = computed(() => ((props.clip?.durationMs ?? 0) / 1000).toFixed(1))

const activeFrameSrc = computed(() => {
  const frame = currentFrame.value
  if (!frame) return ''
  return frameCache.value.get(frame.frameIndex) ?? frame.thumbDataUri
})

const isCurrentFramePinned = computed(() => pinnedMap.value.has(currentIndex.value))

const pinnedList = computed<MicroRecordingKeyframeInput[]>(() =>
  Array.from(pinnedMap.value.entries())
    .sort(([a], [b]) => a - b)
    .map(([frameIndex, caption]) => ({ frameIndex, caption }))
)

const eventMarkers = computed(() => {
  const frames = props.clip?.frames ?? []
  return (props.clip?.correlatedEvents ?? []).map((ev) => ({
    ...ev,
    frameIndex: findNearestFrameIndex(frames, ev.timestampMs)
  }))
})

const eventFrameSet = computed(() => new Set(eventMarkers.value.map((m) => m.frameIndex)))

const commitButtonLabel = computed(() => {
  const count = props.clip?.frames.length ?? 0
  if (exportMode.value === 'contact-sheet') {
    const pinnedCount = pinnedList.value.length
    if (pinnedCount > 0) {
      return `Add Contact Sheet + ${pinnedCount} Pinned to Review Tray`
    }
    return `Add Contact Sheet (${sampledIndices.value.length} frames) to Review Tray`
  }
  if (pinnedList.value.length > 0) {
    return `Add ${pinnedList.value.length} Pinned ${pinnedList.value.length === 1 ? 'Keyframe' : 'Keyframes'} to Review Tray`
  }
  const autoCount = selectRecordingKeyframes(count, []).length
  return `Add ${autoCount} Auto-Sampled ${autoCount === 1 ? 'Frame' : 'Frames'} to Review Tray`
})

function isOutsideRange(frameIndex: number): boolean {
  return frameIndex < rangeStart.value || frameIndex > rangeEnd.value
}

function setRangeStart(): void {
  rangeStart.value = Math.min(maxFrameIndex.value, Math.max(0, currentIndex.value))
  if (rangeEnd.value < rangeStart.value) {
    rangeEnd.value = rangeStart.value
  }
}

function setRangeEnd(): void {
  rangeEnd.value = Math.min(maxFrameIndex.value, Math.max(0, currentIndex.value))
  if (rangeStart.value > rangeEnd.value) {
    rangeStart.value = rangeEnd.value
  }
}

function resetTrim(): void {
  rangeStart.value = 0
  rangeEnd.value = maxFrameIndex.value
}

function framePercent(index: number): number {
  const max = maxFrameIndex.value
  if (max <= 0) return 0
  return (index / max) * 100
}

function stopPlayback(): void {
  playing.value = false
  if (playTimer) {
    clearInterval(playTimer)
    playTimer = null
  }
}

function togglePlay(): void {
  if (!props.clip || props.clip.frames.length <= 1) return
  if (playing.value) {
    stopPlayback()
    return
  }
  if (currentIndex.value < rangeStart.value || currentIndex.value >= rangeEnd.value) {
    currentIndex.value = rangeStart.value
  }
  playing.value = true
  const intervalMs = Math.max(40, Math.round(1000 / props.clip.fps))
  playTimer = setInterval(() => {
    if (!props.clip || currentIndex.value >= rangeEnd.value) {
      stopPlayback()
      return
    }
    currentIndex.value += 1
  }, intervalMs)
}

function stepFrame(delta: number): void {
  stopPlayback()
  const next = Math.min(maxFrameIndex.value, Math.max(0, currentIndex.value + delta))
  currentIndex.value = next
}

function jumpToFrame(index: number): void {
  stopPlayback()
  currentIndex.value = Math.min(maxFrameIndex.value, Math.max(0, index))
}

function jumpToTimestamp(timestampMs: number): void {
  if (!props.clip) return
  jumpToFrame(findNearestFrameIndex(props.clip.frames, timestampMs))
}

function pinCurrentFrame(): void {
  if (!currentFrame.value) return
  const next = new Map(pinnedMap.value)
  const caption = frameNoteInput.value.trim() || `Keyframe #${currentIndex.value + 1}`
  next.set(currentIndex.value, caption)
  pinnedMap.value = next
}

function unpinFrame(frameIndex: number): void {
  if (!pinnedMap.value.has(frameIndex)) return
  const next = new Map(pinnedMap.value)
  next.delete(frameIndex)
  pinnedMap.value = next
  if (frameIndex === currentIndex.value) {
    frameNoteInput.value = ''
  }
}

function cacheFrame(frameIndex: number, dataUri: string): void {
  const next = new Map(frameCache.value)
  if (next.has(frameIndex)) {
    next.delete(frameIndex)
  }
  next.set(frameIndex, dataUri)
  while (next.size > FRAME_CACHE_LIMIT) {
    const oldestKey = next.keys().next().value
    if (oldestKey === undefined) break
    next.delete(oldestKey)
  }
  frameCache.value = next
}

async function fetchFrame(clip: MicroRecordingClip, frameIndex: number): Promise<void> {
  if (frameIndex < 0 || frameIndex >= clip.frames.length) return
  if (frameCache.value.has(frameIndex) || pendingFetches.has(frameIndex)) return
  const bridge = window.kleron?.preview
  if (!bridge?.getRecordingFrame) return

  pendingFetches.add(frameIndex)
  try {
    const res = await bridge.getRecordingFrame(clip.sessionId, {
      recordingId: clip.recordingId,
      frameIndex
    })
    if (props.clip?.recordingId === clip.recordingId && res.dataUri) {
      cacheFrame(frameIndex, res.dataUri)
    }
  } catch {
    // Thumbnail remains visible if full frame fetch fails.
  } finally {
    pendingFetches.delete(frameIndex)
  }
}

function invalidateSheetPreview(): void {
  sheetPreviewUri.value = null
  sheetPreviewZoomed.value = false
  cachedSheetPreview.value = null
}

async function buildContactSheet(): Promise<MicroRecordingContactSheetInput | null> {
  const clip = props.clip
  if (!clip) return null
  const indices = sampleRecordingRange(
    clip.frames.length,
    rangeStart.value,
    rangeEnd.value,
    sheetDensity.value
  )
  const sampledFrames = indices
    .map((idx) => clip.frames[idx])
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
  if (sampledFrames.length === 0) return null

  await Promise.all(sampledFrames.map((f) => fetchFrame(clip, f.frameIndex)))
  const theme = buildAnnotationOverlayTheme(currentTheme.value)
  const startMs = sampledFrames[0].timestampMs
  const endMs = sampledFrames[sampledFrames.length - 1].timestampMs
  const scopeLabel = clip.scope === 'region' ? 'Region' : 'Viewport'
  const headerLabel = `Browser ${scopeLabel} · ${sampledFrames.length} frames (${(startMs / 1000).toFixed(1)}s–${(endMs / 1000).toFixed(1)}s @ ${clip.fps} Hz)`

  const rendered = await renderRecordingContactSheet({
    frames: sampledFrames,
    frameDataUris: frameCache.value,
    pinnedFrameSet: new Set(pinnedMap.value.keys()),
    errorFrameSet: eventFrameSet.value,
    headerLabel,
    theme
  })

  return {
    dataUri: rendered.dataUri,
    thumbDataUri: rendered.thumbDataUri,
    frameIndex: sampledFrames[0].frameIndex,
    timestampMs: startMs,
    caption: `Contact sheet (${sampledFrames.length} frames, ${startMs}ms–${endMs}ms)`
  }
}

async function handlePreviewSheet(): Promise<void> {
  if (!props.clip || buildingSheet.value) return
  stopPlayback()
  buildingSheet.value = true
  try {
    const built = await buildContactSheet()
    if (!built) return
    cachedSheetPreview.value = built
    sheetPreviewUri.value = built.dataUri
    sheetPreviewZoomed.value = false
  } catch (error) {
    notifyError({ title: "Couldn't build motion contact sheet", error })
  } finally {
    buildingSheet.value = false
  }
}

async function handleCommit(): Promise<void> {
  const clip = props.clip
  if (!clip || props.committing || buildingSheet.value) return
  stopPlayback()

  if (exportMode.value === 'keyframes') {
    emit('commit', {
      keyframes: pinnedList.value,
      note: clipNote.value
    })
    return
  }

  if (cachedSheetPreview.value) {
    emit('commit', {
      keyframes: pinnedList.value,
      note: clipNote.value,
      contactSheet: cachedSheetPreview.value
    })
    return
  }

  buildingSheet.value = true
  try {
    const built = await buildContactSheet()
    if (!built) return
    emit('commit', {
      keyframes: pinnedList.value,
      note: clipNote.value,
      contactSheet: built
    })
  } catch (error) {
    notifyError({ title: "Couldn't build motion contact sheet", error })
  } finally {
    buildingSheet.value = false
  }
}

function handleDiscard(): void {
  stopPlayback()
  emit('discard')
}

function onModalOpenChange(open: boolean): void {
  if (!open && props.clip) {
    handleDiscard()
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (!props.clip) return
  const target = event.target as HTMLElement | null
  if (
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  ) {
    return
  }

  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    stepFrame(event.shiftKey ? -5 : -1)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    stepFrame(event.shiftKey ? 5 : 1)
  } else if (event.key === ' ') {
    event.preventDefault()
    togglePlay()
  } else if (event.key === 'Home') {
    event.preventDefault()
    jumpToFrame(0)
  } else if (event.key === 'End') {
    event.preventDefault()
    jumpToFrame(maxFrameIndex.value)
  }
}

watch(
  () => props.clip?.recordingId ?? null,
  (nextId) => {
    stopPlayback()
    if (nextId === activeClipId) return
    activeClipId = nextId
    currentIndex.value = 0
    rangeStart.value = 0
    rangeEnd.value = Math.max(0, (props.clip?.frames.length ?? 1) - 1)
    exportMode.value = (props.clip?.frames.length ?? 0) >= 4 ? 'contact-sheet' : 'keyframes'
    sheetDensity.value = (props.clip?.frames.length ?? 0) > 20 ? 12 : 9
    buildingSheet.value = false
    invalidateSheetPreview()
    frameNoteInput.value = ''
    clipNote.value = ''
    pinnedMap.value = new Map()
    frameCache.value = new Map()
    pendingFetches.clear()

    if (props.clip) {
      void fetchFrame(props.clip, 0)
      void fetchFrame(props.clip, 1)
      void fetchFrame(props.clip, 2)
    }
  },
  { immediate: true }
)

watch([rangeStart, rangeEnd, sheetDensity, exportMode, pinnedMap], () => {
  invalidateSheetPreview()
})

watch(currentIndex, (idx) => {
  frameNoteInput.value = pinnedMap.value.get(idx) ?? ''
  if (props.clip) {
    void fetchFrame(props.clip, idx)
    void fetchFrame(props.clip, idx + 1)
    void fetchFrame(props.clip, idx + 2)
  }
  void nextTick(() => {
    const thumb = filmstripRef.value?.querySelector<HTMLElement>(`[data-frame-index="${idx}"]`)
    thumb?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
  })
})

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  stopPlayback()
  window.removeEventListener('keydown', handleKeydown)
})
</script>
