<template>
  <UModal
    :open="isOpen"
    title="Review Recording"
    :description="headerDescription"
    :ui="{ content: 'sm:max-w-4xl' }"
    @update:open="onModalOpenChange"
  >
    <template #body>
      <div
        v-if="clip && currentFrame"
        class="space-y-4"
        data-testid="micro-recording-scrubber"
      >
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
          class="relative rounded-lg border border-default bg-elevated/30 overflow-hidden flex items-center justify-center min-h-52"
        >
          <img
            :src="activeFrameSrc"
            :alt="`Recorded frame ${currentIndex + 1} at ${currentFrame.timestampMs}ms`"
            class="max-h-[42vh] w-full object-contain select-none"
          />
          <UBadge
            v-if="isCurrentFramePinned"
            label="Pinned"
            icon="i-lucide-pin"
            size="xs"
            color="primary"
            variant="soft"
            class="absolute top-2.5 right-2.5"
          />
        </div>

        <!-- Transport & scrubber slider -->
        <div class="space-y-2">
          <div class="flex items-center gap-2">
            <UButton
              :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'"
              :aria-label="playing ? 'Pause playback' : 'Play recording'"
              size="sm"
              color="neutral"
              variant="outline"
              data-testid="scrubber-play-toggle"
              @click="togglePlay"
            />
            <IconButton
              label="Previous frame"
              icon="i-lucide-chevron-left"
              size="sm"
              variant="ghost"
              color="neutral"
              :disabled="currentIndex <= 0"
              @click="stepFrame(-1)"
            />
            <span class="text-xs font-mono tabular-nums text-muted shrink-0">
              {{ currentIndex + 1 }}/{{ clip.frames.length }} ·
              {{ (currentFrame.timestampMs / 1000).toFixed(1) }}s
            </span>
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
              size="sm"
              variant="ghost"
              color="neutral"
              :disabled="currentIndex >= maxFrameIndex"
              @click="stepFrame(1)"
            />
            <div
              v-if="clip.frames.length > 1"
              class="flex items-center gap-0.5 pl-1.5 border-l border-default shrink-0"
            >
              <UTooltip :text="`Set trim start to frame #${currentIndex + 1}`">
                <UButton
                  label="In"
                  size="xs"
                  variant="ghost"
                  :color="isTrimmed ? 'primary' : 'neutral'"
                  data-testid="scrubber-set-in"
                  @click="setRangeStart"
                />
              </UTooltip>
              <UTooltip :text="`Set trim end to frame #${currentIndex + 1}`">
                <UButton
                  label="Out"
                  size="xs"
                  variant="ghost"
                  :color="isTrimmed ? 'primary' : 'neutral'"
                  data-testid="scrubber-set-out"
                  @click="setRangeEnd"
                />
              </UTooltip>
              <UBadge
                v-if="isTrimmed"
                :label="`#${rangeStart + 1}–#${rangeEnd + 1}`"
                size="xs"
                color="neutral"
                variant="subtle"
                class="tabular-nums"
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
            class="flex items-center gap-1.5 overflow-x-auto pb-1 pt-0.5"
            aria-label="Recorded frames filmstrip"
          >
            <button
              v-for="frame in clip.frames"
              :key="frame.frameIndex"
              :data-frame-index="frame.frameIndex"
              type="button"
              class="relative shrink-0 rounded-md border overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              :class="[
                frame.frameIndex === currentIndex
                  ? 'border-primary ring-2 ring-primary/35'
                  : isOutsideRange(frame.frameIndex)
                    ? 'border-default opacity-35 hover:opacity-75'
                    : 'border-default opacity-85 hover:opacity-100'
              ]"
              :aria-label="`Jump to frame ${frame.frameIndex + 1} at ${frame.timestampMs}ms`"
              @click="jumpToFrame(frame.frameIndex)"
            >
              <img
                :src="frame.thumbDataUri"
                :alt="`Frame ${frame.frameIndex + 1}`"
                class="h-12 w-18 object-cover block"
              />
              <span
                v-if="pinnedMap.has(frame.frameIndex)"
                class="absolute top-1 right-1 size-2 rounded-full bg-primary ring-1 ring-default"
              />
              <span
                v-if="eventFrameSet.has(frame.frameIndex)"
                class="absolute bottom-1 right-1 size-2 rounded-full bg-error ring-1 ring-default"
              />
            </button>
          </div>
        </div>

        <!-- Frame annotation row -->
        <div class="flex items-center gap-2">
          <UInput
            v-model="frameNoteInput"
            size="sm"
            class="flex-1 min-w-0"
            :placeholder="`Add a note to frame #${currentIndex + 1} (Enter to pin)…`"
            data-testid="scrubber-frame-note"
            @keydown.enter.prevent="pinCurrentFrame"
          />
          <UButton
            :label="isCurrentFramePinned ? 'Update' : 'Pin frame'"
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

        <!-- Pinned keyframe chips (hidden when empty) -->
        <div
          v-if="pinnedList.length > 0"
          class="flex flex-wrap items-center gap-1.5"
        >
          <div
            v-for="pin in pinnedList"
            :key="pin.frameIndex"
            class="inline-flex items-center gap-1 rounded-md border border-default bg-elevated/40 pl-2 pr-0.5 py-0.5 max-w-full"
          >
            <button
              type="button"
              class="inline-flex items-center gap-1.5 text-xs text-default min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-xs"
              @click="jumpToFrame(pin.frameIndex)"
            >
              <span class="font-mono text-muted tabular-nums shrink-0">
                #{{ pin.frameIndex + 1 }} ·
                {{ ((clip.frames[pin.frameIndex]?.timestampMs ?? 0) / 1000).toFixed(1) }}s
              </span>
              <span class="truncate max-w-48">{{ pin.caption }}</span>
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

        <!-- Correlated Insights errors (hidden when empty) -->
        <div
          v-if="clip.correlatedEvents.length > 0"
          class="rounded-lg border border-error/30 bg-error/5 p-2.5 space-y-1.5"
        >
          <div class="flex items-center gap-1.5 text-xs text-error">
            <UIcon
              name="i-lucide-triangle-alert"
              class="size-3.5 shrink-0"
            />
            <span class="tabular-nums">
              {{ clip.correlatedEvents.length }}
              {{
                clip.correlatedEvents.length === 1
                  ? 'console/network error'
                  : 'console/network errors'
              }}
              during clip
            </span>
          </div>
          <div class="space-y-1 max-h-32 overflow-y-auto">
            <button
              v-for="(ev, idx) in clip.correlatedEvents"
              :key="idx"
              type="button"
              class="w-full flex items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-error/10 transition-colors cursor-pointer"
              @click="jumpToTimestamp(ev.timestampMs)"
            >
              <UBadge
                :label="ev.source"
                size="xs"
                :color="ev.source === 'network' ? 'warning' : 'error'"
                variant="subtle"
                class="shrink-0"
              />
              <span class="font-mono text-muted tabular-nums shrink-0">
                +{{ ev.timestampMs }}ms
              </span>
              <span class="text-default truncate flex-1 min-w-0">
                {{ ev.summary }}
              </span>
            </button>
          </div>
        </div>

        <!-- Overall clip note -->
        <UTextarea
          v-model="clipNote"
          size="sm"
          placeholder="Add an overall note for the agent (optional)…"
          aria-label="Overall recording note"
          autoresize
          :rows="2"
          :maxrows="4"
          class="w-full"
          data-testid="scrubber-clip-note"
        />

        <!-- Single calm export row -->
        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-default">
          <div class="flex flex-wrap items-center gap-2">
            <UFieldGroup size="sm">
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
                label="Keyframes"
                icon="i-lucide-pin"
                :color="exportMode === 'keyframes' ? 'primary' : 'neutral'"
                :variant="exportMode === 'keyframes' ? 'soft' : 'outline'"
                :aria-pressed="exportMode === 'keyframes'"
                data-testid="scrubber-mode-keyframes"
                @click="exportMode = 'keyframes'"
              />
            </UFieldGroup>

            <USelect
              v-if="exportMode === 'contact-sheet'"
              v-model="sheetDensity"
              :items="densityItems"
              value-key="value"
              size="sm"
              aria-label="Contact sheet frame count"
              class="w-30"
              data-testid="scrubber-density-select"
            />

            <UButton
              v-if="exportMode === 'contact-sheet'"
              :label="sheetPreviewUri ? 'Refresh' : 'Preview'"
              icon="i-lucide-eye"
              size="sm"
              color="neutral"
              variant="ghost"
              :loading="buildingSheet"
              :disabled="!clip || clip.frames.length === 0 || buildingSheet"
              data-testid="scrubber-preview-sheet-btn"
              @click="handlePreviewSheet"
            />
          </div>

          <span class="text-xs text-muted tabular-nums">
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
          size="sm"
          color="neutral"
          variant="ghost"
          data-testid="scrubber-discard-btn"
          @click="handleDiscard"
        />
        <UButton
          label="Add to Review Tray"
          icon="i-lucide-clipboard-plus"
          size="sm"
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

const densityItems = MICRO_RECORDING_CONTACT_SHEET_COUNTS.map((value) => ({
  label: `${value} frames`,
  value
}))

const headerDescription = computed(() => {
  if (!props.clip) return 'Scrub frames and annotate what to send to the Review Tray.'
  const parts = [
    scopeBadgeLabel.value,
    `${durationLabel.value}s`,
    `${props.clip.frames.length} frames @ ${props.clip.fps} Hz`
  ]
  if (props.clip.correlatedEvents.length > 0) {
    const n = props.clip.correlatedEvents.length
    parts.push(`${n} correlated ${n === 1 ? 'error' : 'errors'}`)
  }
  return parts.join(' · ')
})

const exportSummaryLabel = computed(() => {
  if (!props.clip || props.clip.frames.length === 0) return ''
  if (exportMode.value === 'contact-sheet') {
    const indices = sampledIndices.value
    const startSec = ((props.clip.frames[indices[0]]?.timestampMs ?? 0) / 1000).toFixed(1)
    const endSec = (
      (props.clip.frames[indices[indices.length - 1]]?.timestampMs ?? 0) / 1000
    ).toFixed(1)
    const base = `${indices.length}-frame grid · ${startSec}s–${endSec}s`
    if (pinnedList.value.length > 0) {
      return `${base} + ${pinnedList.value.length} ${pinnedList.value.length === 1 ? 'pin' : 'pins'}`
    }
    return base
  }
  if (pinnedList.value.length > 0) {
    return `${pinnedList.value.length} pinned ${pinnedList.value.length === 1 ? 'frame' : 'frames'}`
  }
  const autoCount = selectRecordingKeyframes(props.clip.frames.length, []).length
  return `${autoCount} auto-sampled ${autoCount === 1 ? 'frame' : 'frames'}`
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
