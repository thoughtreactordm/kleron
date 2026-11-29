<template>
  <DockviewProviders>
    <!-- While fullscreen, teleport to <body> so the overlay escapes Dockview's
         stacking context and paints above root-level fixed chrome (BottomBar).
         Disabled otherwise → the panel renders in place, video keeps playing. -->
    <Teleport
      to="body"
      :disabled="!isFullscreen"
    >
      <!-- Explorer (or Git changes) file drags drop in here, filling the panel.
           "Fullscreen" is a fixed overlay — the native Fullscreen API is a no-op
           in this frameless window — on a black ground that keeps the transport
           bar legible. -->
      <!-- raw-colour-ok: fullscreen video ground -->
      <div
        class="flex size-full flex-col overflow-hidden"
        data-panel-body
        :class="{
          'fixed inset-0 z-1000 bg-black': isFullscreen,
          'ring-2 ring-inset ring-primary/50': isDragOver
        }"
        @dragenter="onDragEnter"
        @dragover="onDragOver"
        @dragleave="onDragLeave"
        @drop="onDrop"
      >
        <!-- File couldn't be read (missing / outside project) -->
        <div
          v-if="entry?.error"
          class="media-stage"
        >
          <PanelEmpty
            icon="i-lucide-file-x"
            title="Can't open media"
            :description="entry.error"
          />
        </div>

        <!-- Decoded by Chromium but the codec/container isn't playable -->
        <div
          v-else-if="failed"
          class="media-stage"
        >
          <PanelEmpty
            icon="i-lucide-triangle-alert"
            title="Unsupported media"
            description="This file's format can't be displayed by the built-in player."
          />
        </div>

        <!-- Loaded — render the appropriate element with rich controls -->
        <template v-else-if="entry?.url">
          <!-- Image: zoom toolbar. PanelHeader has no background of its own,
               so it reads as part of the tab above it. -->
          <PanelHeader v-if="entry.kind === 'image'">
            <div class="flex items-center gap-1">
              <UButton
                icon="i-lucide-zoom-out"
                size="xs"
                variant="ghost"
                color="neutral"
                :disabled="imageZoom <= MIN_ZOOM"
                @click="zoomBy(1 / ZOOM_STEP)"
              />
              <span class="media-zoom-label">{{ Math.round(imageZoom * 100) }}%</span>
              <UButton
                icon="i-lucide-zoom-in"
                size="xs"
                variant="ghost"
                color="neutral"
                :disabled="imageZoom >= MAX_ZOOM"
                @click="zoomBy(ZOOM_STEP)"
              />
              <UButton
                icon="i-lucide-maximize"
                size="xs"
                variant="ghost"
                color="neutral"
                label="Fit"
                :disabled="imageZoom === 1 && panX === 0 && panY === 0"
                @click="resetView"
              />
            </div>
          </PanelHeader>

          <!-- Stage -->
          <div
            class="media-stage"
            :class="{ 'is-image': entry.kind === 'image' }"
          >
            <img
              v-if="entry.kind === 'image'"
              ref="imageEl"
              :src="entry.url"
              :alt="entry.name"
              class="media-image"
              :style="imageStyle"
              draggable="false"
              @wheel.prevent="onWheel"
              @pointerdown="onImgPointerDown"
              @pointermove="onImgPointerMove"
              @pointerup="onImgPointerUp"
              @pointercancel="onImgPointerUp"
              @error="failed = true"
            />

            <video
              v-else-if="entry.kind === 'video'"
              ref="mediaEl"
              :src="entry.url"
              class="media-video"
              @loadedmetadata="onLoadedMetadata"
              @timeupdate="onTimeUpdate"
              @play="isPlaying = true"
              @pause="isPlaying = false"
              @ended="isPlaying = false"
              @error="failed = true"
            />

            <div
              v-else
              class="media-audio-wrap"
            >
              <canvas
                ref="waveformCanvas"
                class="media-waveform"
                @pointerdown="onWaveformPointer"
                @pointermove="onWaveformPointer"
              />
              <audio
                ref="mediaEl"
                :src="entry.url"
                class="sr-only"
                @loadedmetadata="onLoadedMetadata"
                @timeupdate="onTimeUpdate"
                @play="isPlaying = true"
                @pause="isPlaying = false"
                @ended="isPlaying = false"
                @error="failed = true"
              />
            </div>
          </div>

          <!-- Transport (audio + video) -->
          <div
            v-if="entry.kind !== 'image'"
            class="media-transport"
          >
            <UButton
              :icon="isPlaying ? 'i-lucide-pause' : 'i-lucide-play'"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="togglePlay"
            />
            <span class="media-time">{{ fmtTime(currentTime) }}</span>

            <!-- Video gets a linear scrub bar; audio scrubs via its waveform. -->
            <div
              v-if="entry.kind === 'video'"
              ref="scrubTrack"
              class="media-scrub"
              @pointerdown="onScrubPointer"
              @pointermove="onScrubPointer"
              @pointerup="onScrubPointerUp"
              @pointercancel="onScrubPointerUp"
            >
              <div
                class="media-scrub-fill"
                :style="{ width: progressPct }"
              />
              <div
                class="media-scrub-thumb"
                :style="{ left: progressPct }"
              />
            </div>
            <div
              v-else
              class="media-transport-spacer"
            />

            <span class="media-time">{{ fmtTime(duration) }}</span>

            <USelect
              v-model="playbackRate"
              :items="PLAYBACK_SPEED_ITEMS"
              value-key="value"
              size="xs"
              class="w-20"
              :ui="{ content: 'z-[1001]' }"
            />

            <UButton
              v-if="entry.kind === 'video'"
              :icon="isFullscreen ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="toggleFullscreen"
            />
          </div>
        </template>

        <!-- Reading bytes -->
        <div
          v-else-if="hydrating"
          class="media-stage"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-8 text-muted animate-spin"
          />
        </div>

        <!-- Nothing bound (picker "New Media", or restored empty) -->
        <div
          v-else
          class="media-stage"
        >
          <MediaEmptyState :instance-id="instanceId" />
        </div>
      </div>
    </Teleport>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import MediaEmptyState from './media/MediaEmptyState.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { dockviewApi } from '@renderer/stores/layout'
import {
  getMediaEntry,
  ensureMediaLoaded,
  isMediaPath,
  openMediaIn
} from '@renderer/composables/useMediaPanel'
import { CONTEXT_CARD_MIME, type ContextCard } from '@shared/contextCards'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  params: {
    api: DockviewPanelApi
    params: Record<string, unknown>
  }
}>()

const settingsStore = useSettingsStore()

const instanceId = computed(() => props.params?.api?.id ?? '')
const entry = computed(() => getMediaEntry(instanceId.value))
const failed = ref(false)
const hydrating = ref(false)

const PLAYBACK_SPEED_ITEMS = [
  { label: '0.5x', value: 0.5 },
  { label: '0.75x', value: 0.75 },
  { label: '1x', value: 1 },
  { label: '1.25x', value: 1.25 },
  { label: '1.5x', value: 1.5 },
  { label: '2x', value: 2 }
]

// ── Image: zoom + pan ──────────────────────────────────────────────────────
const ZOOM_STEP = 1.25
const MIN_ZOOM = 0.2
const MAX_ZOOM = 8

const imageEl = ref<HTMLImageElement | null>(null)
const imageZoom = ref(readPersistedZoom())
const panX = ref(0)
const panY = ref(0)
const panning = ref(false)
let panOrigin = { x: 0, y: 0 }

function readPersistedZoom(): number {
  const z = props.params?.params?.imageZoom
  return typeof z === 'number' && z >= MIN_ZOOM && z <= MAX_ZOOM ? z : 1
}

const imageStyle = computed(() => ({
  transform: `translate(${panX.value}px, ${panY.value}px) scale(${imageZoom.value})`,
  cursor: imageZoom.value > 1 ? (panning.value ? 'grabbing' : 'grab') : 'default'
}))

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
}

function zoomBy(factor: number): void {
  const next = clampZoom(imageZoom.value * factor)
  imageZoom.value = Number(next.toFixed(3))
  if (imageZoom.value <= 1) {
    panX.value = 0
    panY.value = 0
  }
}

function resetView(): void {
  imageZoom.value = 1
  panX.value = 0
  panY.value = 0
}

function onWheel(e: WheelEvent): void {
  zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP)
}

function onImgPointerDown(e: PointerEvent): void {
  if (imageZoom.value <= 1) return
  panning.value = true
  panOrigin = { x: e.clientX - panX.value, y: e.clientY - panY.value }
  imageEl.value?.setPointerCapture(e.pointerId)
}

function onImgPointerMove(e: PointerEvent): void {
  if (!panning.value) return
  panX.value = e.clientX - panOrigin.x
  panY.value = e.clientY - panOrigin.y
}

function onImgPointerUp(e: PointerEvent): void {
  panning.value = false
  imageEl.value?.releasePointerCapture?.(e.pointerId)
}

// Persist zoom into the panel's layout params so it survives reopen / restore.
// Spread the live params, not the mount-time props: a panel filled in place
// gained its `path` after mount, and a stale spread would drop it.
watch(imageZoom, (z) => {
  const api = props.params?.api
  if (!api) return
  const live = dockviewApi.value?.getPanel(api.id)?.params ?? props.params.params ?? {}
  api.updateParameters({ ...live, imageZoom: z })
})

// ── Audio / video: transport ───────────────────────────────────────────────
const mediaEl = ref<HTMLMediaElement | null>(null)
const isPlaying = ref(false)
const currentTime = ref(0)
const duration = ref(0)
const playbackRate = ref(readDefaultSpeed())

function readDefaultSpeed(): number {
  const s = settingsStore.get('media.defaultPlaybackSpeed') as number
  return typeof s === 'number' ? s : 1
}

const progressRatio = computed(() => (duration.value > 0 ? currentTime.value / duration.value : 0))
const progressPct = computed(() => `${(progressRatio.value * 100).toFixed(2)}%`)

function togglePlay(): void {
  const el = mediaEl.value
  if (!el) return
  if (!el.paused) {
    el.pause()
    return
  }
  el.play().catch((error: unknown) => {
    // A pause that lands before playback starts aborts the play: not a failure.
    if (error instanceof DOMException && error.name === 'AbortError') return
    notifyError({ title: "Couldn't play this file", error })
  })
}

function onLoadedMetadata(): void {
  const el = mediaEl.value
  if (!el) return
  duration.value = Number.isFinite(el.duration) ? el.duration : 0
  el.playbackRate = playbackRate.value
}

function onTimeUpdate(): void {
  currentTime.value = mediaEl.value?.currentTime ?? 0
}

function seekToRatio(ratio: number): void {
  const el = mediaEl.value
  if (!el || duration.value <= 0) return
  const r = Math.min(1, Math.max(0, ratio))
  el.currentTime = r * duration.value
  currentTime.value = el.currentTime
}

watch(playbackRate, (r) => {
  if (mediaEl.value) mediaEl.value.playbackRate = r
})

function fmtTime(s: number): string {
  if (!Number.isFinite(s) || s < 0) return '0:00'
  const total = Math.floor(s)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`
}

// Video linear scrub
const scrubTrack = ref<HTMLElement | null>(null)
const scrubbing = ref(false)

function ratioFromPointer(el: HTMLElement, clientX: number): number {
  const rect = el.getBoundingClientRect()
  return rect.width > 0 ? (clientX - rect.left) / rect.width : 0
}

function onScrubPointer(e: PointerEvent): void {
  if (e.type === 'pointerdown') {
    scrubbing.value = true
    scrubTrack.value?.setPointerCapture(e.pointerId)
  }
  if (!scrubbing.value || !scrubTrack.value) return
  seekToRatio(ratioFromPointer(scrubTrack.value, e.clientX))
}

function onScrubPointerUp(e: PointerEvent): void {
  scrubbing.value = false
  scrubTrack.value?.releasePointerCapture?.(e.pointerId)
}

// Video fullscreen — the native HTML Fullscreen API is a no-op in this
// frameless/hidden-titlebar Electron window (requestFullscreen() resolves
// never, so the element never enters fullscreen). Use a CSS fixed-overlay
// "maximize" that fills the renderer viewport instead — fully reliable and
// keeps the transport controls in view.
const isFullscreen = ref(false)
function toggleFullscreen(): void {
  isFullscreen.value = !isFullscreen.value
}
function onFsKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && isFullscreen.value) {
    e.preventDefault()
    isFullscreen.value = false
  }
}

// ── Audio waveform (Web Audio API) ──────────────────────────────────────────
const ENVELOPE_SAMPLES = 4096
const waveformCanvas = ref<HTMLCanvasElement | null>(null)
const envelope = ref<Float32Array | null>(null)
let resizeObserver: ResizeObserver | null = null

const waveformResolution = computed(() => settingsStore.get('media.waveformResolution') as number)

async function buildEnvelope(url: string): Promise<Float32Array | null> {
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  const ctx = new Ctx()
  try {
    const bytes = await (await fetch(url)).arrayBuffer()
    const audio = await ctx.decodeAudioData(bytes)
    const ch0 = audio.getChannelData(0)
    const ch1 = audio.numberOfChannels > 1 ? audio.getChannelData(1) : null
    const block = Math.max(1, Math.floor(ch0.length / ENVELOPE_SAMPLES))
    const env = new Float32Array(ENVELOPE_SAMPLES)
    for (let i = 0; i < ENVELOPE_SAMPLES; i++) {
      let peak = 0
      const start = i * block
      for (let j = 0; j < block; j++) {
        const idx = start + j
        if (idx >= ch0.length) break
        const v = ch1 ? Math.max(Math.abs(ch0[idx]), Math.abs(ch1[idx])) : Math.abs(ch0[idx])
        if (v > peak) peak = v
      }
      env[i] = peak
    }
    return env
  } catch {
    return null
  } finally {
    void ctx.close()
  }
}

function cssVar(el: HTMLElement, name: string, fallback: string): string {
  const v = getComputedStyle(el).getPropertyValue(name).trim()
  return v || fallback
}

function drawWaveform(): void {
  const canvas = waveformCanvas.value
  const env = envelope.value
  if (!canvas) return
  const dpr = window.devicePixelRatio || 1
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (w === 0 || h === 0) return
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, w, h)
  if (!env) return

  const bars = Math.max(8, Math.min(512, Math.floor(waveformResolution.value)))
  // Canvas needs a literal colour; the themed variables win whenever they resolve.
  const playedColor = cssVar(canvas, '--ui-primary', '#6366f1') // raw-colour-ok: fallback
  const baseColor = cssVar(canvas, '--ui-border-accented', '#52525b') // raw-colour-ok: fallback
  const gap = bars > 160 ? 1 : 2
  const barW = Math.max(1, w / bars - gap)
  const mid = h / 2
  const playedBars = Math.floor(progressRatio.value * bars)
  const step = env.length / bars

  for (let i = 0; i < bars; i++) {
    let peak = 0
    const s = Math.floor(i * step)
    const e = Math.floor((i + 1) * step)
    for (let j = s; j < e; j++) if (env[j] > peak) peak = env[j]
    const barH = Math.max(1, peak * (h - 4))
    const x = i * (w / bars)
    ctx.fillStyle = i <= playedBars ? playedColor : baseColor
    ctx.fillRect(x, mid - barH / 2, barW, barH)
  }
}

function onWaveformPointer(e: PointerEvent): void {
  // Only seek while a button is held (pointerdown sets buttons; hover is buttons=0).
  if (e.type === 'pointermove' && e.buttons === 0) return
  const canvas = waveformCanvas.value
  if (!canvas) return
  seekToRatio(ratioFromPointer(canvas, e.clientX))
}

// Redraw on progress + resolution changes.
watch([progressRatio, waveformResolution], () => drawWaveform())

// The canvas only exists once audio is bound — which, for a panel filled in
// place or switched from an image, is after mount.
watch(waveformCanvas, (el) => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (!el) return
  resizeObserver = new ResizeObserver(() => drawWaveform())
  resizeObserver.observe(el)
})

// ── Drop a file in from the Explorer ─────────────────────────────────────────
// Explorer rows (and Git changes) drag a file context card; its `filePath` is
// what we open. Only the MIME type is readable until the drop lands, so a
// non-media file is rejected on drop rather than while hovering.
const toast = useToast()
const dragDepth = ref(0)
const isDragOver = ref(false)

function isCardDrag(dt: DataTransfer | null): boolean {
  return !!dt && dt.types.includes(CONTEXT_CARD_MIME)
}

function resetDragState(): void {
  dragDepth.value = 0
  isDragOver.value = false
}

function onDragEnter(e: DragEvent): void {
  if (!isCardDrag(e.dataTransfer)) return
  e.preventDefault()
  dragDepth.value++
  isDragOver.value = true
}

function onDragOver(e: DragEvent): void {
  if (!isCardDrag(e.dataTransfer)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
}

function onDragLeave(): void {
  if (--dragDepth.value <= 0) resetDragState()
}

function droppedFilePath(dt: DataTransfer): string | null {
  try {
    const parsed = JSON.parse(dt.getData(CONTEXT_CARD_MIME)) as ContextCard | ContextCard[]
    const card = Array.isArray(parsed) ? parsed[0] : parsed
    const path = card?.source?.metadata?.filePath
    return typeof path === 'string' ? path : null
  } catch {
    return null
  }
}

function onDrop(e: DragEvent): void {
  if (!isCardDrag(e.dataTransfer)) return
  e.preventDefault()
  resetDragState()
  const path = e.dataTransfer ? droppedFilePath(e.dataTransfer) : null
  if (!path) return
  if (!isMediaPath(path)) {
    toast.add({
      title: 'Not a media file',
      description: 'Drop an image, audio, or video file to open it here.',
      color: 'warning',
      icon: 'i-lucide-alert-triangle'
    })
    return
  }
  void openMediaIn(instanceId.value, path)
}

// ── Lifecycle: react to the bound entry changing ────────────────────────────
// `resetImageView` is false on the first bind so a zoom restored from persisted
// params survives; a genuine path change (new file) resets the view.
async function bindEntry(resetImageView = false): Promise<void> {
  failed.value = false
  if (resetImageView) resetView()
  isPlaying.value = false
  currentTime.value = 0
  duration.value = 0
  envelope.value = null

  const e = entry.value
  if (e?.kind === 'audio' && e.url) {
    const env = await buildEnvelope(e.url)
    envelope.value = env
    await nextTick()
    drawWaveform()
  }
}

watch(
  () => entry.value?.path,
  (newPath, oldPath) => void bindEntry(!!oldPath && newPath !== oldPath)
)

onMounted(async () => {
  // Re-open / layout-restore: hydrate from the persisted path if needed.
  if (!entry.value) {
    const path = props.params?.params?.path
    if (typeof path === 'string') {
      hydrating.value = true
      try {
        await ensureMediaLoaded(instanceId.value, path)
      } finally {
        hydrating.value = false
      }
    }
  }
  await bindEntry()

  window.addEventListener('keydown', onFsKeydown)
  document.addEventListener('dragend', resetDragState)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  window.removeEventListener('keydown', onFsKeydown)
  document.removeEventListener('dragend', resetDragState)
})
</script>

<style scoped>
.media-zoom-label {
  min-width: 44px;
  text-align: center;
  font-size: 12px;
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.media-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  overflow: hidden;
}

.media-stage.is-image {
  padding: 0;
}

.media-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  user-select: none;
  -webkit-user-drag: none;
  will-change: transform;
}

.media-video {
  max-width: 100%;
  max-height: 100%;
  background: #000; /* raw-colour-ok: video letterbox */
}

.media-audio-wrap {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.media-waveform {
  width: 100%;
  height: 100%;
  max-height: 240px;
  cursor: pointer;
}

.media-transport {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-top: 1px solid var(--ui-border);
  background: var(--ui-bg-elevated);
}

.media-time {
  font-size: 11px;
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
  min-width: 36px;
  text-align: center;
}

.media-transport-spacer {
  flex: 1;
}

.media-scrub {
  position: relative;
  flex: 1;
  height: 16px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
}

.media-scrub::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 4px;
  border-radius: 9999px;
  background: var(--ui-border-accented);
}

.media-scrub-fill {
  position: absolute;
  left: 0;
  height: 4px;
  border-radius: 9999px;
  background: var(--ui-primary);
}

.media-scrub-thumb {
  position: absolute;
  width: 10px;
  height: 10px;
  border-radius: 9999px;
  background: var(--ui-primary);
  transform: translateX(-50%);
  pointer-events: none;
}
</style>
