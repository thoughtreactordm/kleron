<template>
  <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- Stripped content is worth saying out loud: an SVG that quietly loses a
         chunk of itself otherwise reads as a broken artifact. -->
    <UAlert
      v-if="sanitized.removed > 0"
      :description="`Sanitizer removed ${sanitized.removed} unsafe node${sanitized.removed === 1 ? '' : 's'} — scripts, event handlers and <foreignObject> are stripped before an artifact is drawn.`"
      icon="i-lucide-shield-check"
      color="neutral"
      variant="subtle"
      :ui="{ root: 'rounded-none border-x-0 border-t-0', description: 'text-xs' }"
    />

    <PanelEmpty
      v-if="!sanitized.markup"
      icon="i-lucide-image-off"
      title="Nothing to draw"
      description="Nothing survived sanitization — the source may not be valid SVG."
    />
    <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- pan/zoom viewport: double-click fits, and so does F/0 from @keydown -->
    <div
      v-else
      ref="viewportEl"
      class="relative min-h-0 flex-1 overflow-hidden focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      tabindex="0"
      @wheel.prevent="onWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @dblclick="fitToViewport"
      @keydown="onKeydown"
    >
      <div class="flex size-full items-center justify-center p-4">
        <!-- v-html of agent-authored markup — safe only because every path into
             `source` has been through `sanitizeArtifactSvg`. -->
        <div
          ref="contentEl"
          :style="contentStyle"
          :class="[
            'shrink-0',
            // Agent-authored SVG assumes a light canvas — dark strokes on the
            // app's dark surface would be invisible. Mermaid is themed to the
            // app instead, so it opts out. raw-colour-ok: the paper is white by design.
            surface === 'paper' ? 'rounded-md bg-white p-4 shadow-sm' : ''
          ]"
          v-html="sanitized.markup"
        />
      </div>
    </div>

    <!-- Zoom controls. Diagrams arrive at whatever size their generator chose —
         usually far too small to read — so the view is never stuck at 1:1. -->
    <div
      v-if="sanitized.markup"
      class="fx-overlay absolute bottom-2 right-2 flex items-center gap-0.5 rounded-md border border-default bg-elevated/90 p-0.5 shadow-sm backdrop-blur"
    >
      <UTooltip
        text="Zoom out"
        :kbds="['-']"
      >
        <UButton
          icon="i-lucide-zoom-out"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Zoom out"
          :disabled="scale <= MIN_ZOOM"
          @click="zoomBy(1 / ZOOM_STEP)"
        />
      </UTooltip>
      <UTooltip
        text="Actual size"
        :kbds="['0']"
      >
        <UButton
          :label="`${Math.round(scale * 100)}%`"
          size="xs"
          variant="ghost"
          color="neutral"
          class="w-14 justify-center font-mono tabular-nums"
          @click="zoomTo(1)"
        />
      </UTooltip>
      <UTooltip
        text="Zoom in"
        :kbds="['+']"
      >
        <UButton
          icon="i-lucide-zoom-in"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Zoom in"
          :disabled="scale >= MAX_ZOOM"
          @click="zoomBy(ZOOM_STEP)"
        />
      </UTooltip>
      <UTooltip
        text="Fit to panel, or double-click"
        :kbds="['F']"
      >
        <UButton
          icon="i-lucide-maximize"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Fit to panel"
          @click="fitToViewport"
        />
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import { sanitizeArtifactSvg } from '@renderer/utils/artifactSvg'

const props = withDefaults(
  defineProps<{
    /** Raw SVG markup — artifact source, or mermaid's rendered output. */
    source: string
    /** `paper` draws on a white card; `app` on the panel's own surface. */
    surface?: 'paper' | 'app'
    /**
     * Whether "fit" may scale *up*. Right for generated diagrams, which are
     * sized by their node count and are usually unreadably small; wrong for
     * hand-authored SVG, where the author picked the size on purpose.
     */
    upscaleToFit?: boolean
  }>(),
  { surface: 'paper', upscaleToFit: false }
)

const sanitized = computed(() => sanitizeArtifactSvg(props.source))

// ── Zoom + pan ──────────────────────────────────────────────────────────────
// Transform-based, mirroring MediaPanel's image viewer: no scrollbars, pan by
// dragging, and the wheel zooms about the pointer so you can dive into a corner
// of a large diagram without chasing it back to the centre.

const ZOOM_STEP = 1.25
const MIN_ZOOM = 0.1
const MAX_ZOOM = 8
/** Fit stops here when upscaling — a three-node diagram blown up to 8× is absurd. */
const MAX_FIT = 3
/** Matches the stage's `p-4`; fit should leave that breathing room intact. */
const STAGE_PADDING = 16

const viewportEl = ref<HTMLElement | null>(null)
const contentEl = ref<HTMLElement | null>(null)

const scale = ref(1)
const panX = ref(0)
const panY = ref(0)
const panning = ref(false)
/** Natural (unscaled) size of the drawing, in CSS px. */
const natural = ref({ w: 0, h: 0 })
/**
 * Once the user has picked a zoom themselves, a panel resize must not yank it
 * back to fit — but before that, re-fitting on resize is what they expect.
 */
let userAdjusted = false
let panOrigin = { x: 0, y: 0 }

const pannable = computed(() => {
  const vp = viewportEl.value
  if (!vp) return false
  return (
    natural.value.w * scale.value > vp.clientWidth ||
    natural.value.h * scale.value > vp.clientHeight
  )
})

const contentStyle = computed(() => ({
  transform: `translate(${panX.value}px, ${panY.value}px) scale(${scale.value})`,
  cursor: pannable.value ? (panning.value ? 'grabbing' : 'grab') : 'default'
}))

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/**
 * A `width="100%" style="max-width:Npx"` root — what mermaid emits — collapses
 * to whatever the pane gives it, which defeats both zooming and measuring. The
 * viewBox is the real size, so it is pinned on as explicit px.
 */
function measure(): void {
  const svg = contentEl.value?.querySelector('svg')
  if (!svg) {
    natural.value = { w: 0, h: 0 }
    return
  }

  const box = svg.viewBox?.baseVal
  let w = box && box.width > 0 ? box.width : attrPx(svg, 'width')
  let h = box && box.height > 0 ? box.height : attrPx(svg, 'height')

  if (!w || !h) {
    // No intrinsic size declared anywhere — fall back to what it laid out as,
    // undoing the current transform so the number is the unscaled one.
    const rect = svg.getBoundingClientRect()
    w = w || rect.width / scale.value
    h = h || rect.height / scale.value
  }
  if (!w || !h) {
    natural.value = { w: 0, h: 0 }
    return
  }

  svg.style.setProperty('width', `${w}px`, 'important')
  svg.style.setProperty('height', `${h}px`, 'important')
  svg.style.setProperty('max-width', 'none', 'important')
  natural.value = { w, h }
}

/** `width="50%"` is not a size we can zoom against; only absolute values count. */
function attrPx(svg: SVGSVGElement, name: 'width' | 'height'): number {
  const raw = svg.getAttribute(name)?.trim()
  if (!raw || raw.endsWith('%')) return 0
  const n = Number.parseFloat(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Pan is bounded by the overflow, so content can never be dragged off-screen. */
function clampPan(): void {
  const vp = viewportEl.value
  if (!vp) return
  const limitX = Math.max(0, (natural.value.w * scale.value - vp.clientWidth) / 2)
  const limitY = Math.max(0, (natural.value.h * scale.value - vp.clientHeight) / 2)
  panX.value = clamp(panX.value, -limitX, limitX)
  panY.value = clamp(panY.value, -limitY, limitY)
}

function fitToViewport(): void {
  const vp = viewportEl.value
  // A panel sitting as an inactive dockview tab measures 0×0, and fitting to
  // that would open the artifact at minimum zoom. The resize observer refits
  // the moment it has a rectangle to work with.
  if (!vp || !vp.clientWidth || !vp.clientHeight) return

  if (!natural.value.w || !natural.value.h) measure()
  const { w, h } = natural.value
  if (!w || !h) return

  const available = {
    w: Math.max(1, vp.clientWidth - STAGE_PADDING * 2),
    h: Math.max(1, vp.clientHeight - STAGE_PADDING * 2)
  }
  const ceiling = props.upscaleToFit ? MAX_FIT : 1
  scale.value = Number(
    clamp(Math.min(available.w / w, available.h / h), MIN_ZOOM, ceiling).toFixed(3)
  )
  panX.value = 0
  panY.value = 0
  userAdjusted = false
}

function zoomTo(next: number, anchor?: { x: number; y: number }): void {
  const previous = scale.value
  const clamped = Number(clamp(next, MIN_ZOOM, MAX_ZOOM).toFixed(3))
  if (clamped === previous) return

  const vp = viewportEl.value
  if (anchor && vp) {
    // Keep the point under the cursor fixed: the content is centred in the
    // viewport, so everything is measured from its centre.
    const rect = vp.getBoundingClientRect()
    const offsetX = anchor.x - (rect.left + rect.width / 2)
    const offsetY = anchor.y - (rect.top + rect.height / 2)
    const ratio = clamped / previous
    panX.value = offsetX * (1 - ratio) + panX.value * ratio
    panY.value = offsetY * (1 - ratio) + panY.value * ratio
  }

  scale.value = clamped
  userAdjusted = true
  clampPan()
}

function zoomBy(factor: number, anchor?: { x: number; y: number }): void {
  zoomTo(scale.value * factor, anchor)
}

function onWheel(e: WheelEvent): void {
  zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, { x: e.clientX, y: e.clientY })
}

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0 || !pannable.value) return
  panning.value = true
  panOrigin = { x: e.clientX - panX.value, y: e.clientY - panY.value }
  viewportEl.value?.setPointerCapture(e.pointerId)
}

function onPointerMove(e: PointerEvent): void {
  if (!panning.value) return
  panX.value = e.clientX - panOrigin.x
  panY.value = e.clientY - panOrigin.y
  clampPan()
}

function onPointerUp(e: PointerEvent): void {
  if (!panning.value) return
  panning.value = false
  viewportEl.value?.releasePointerCapture?.(e.pointerId)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.ctrlKey || e.metaKey || e.altKey) return

  switch (e.key) {
    case '+':
    case '=':
      zoomBy(ZOOM_STEP)
      break
    case '-':
    case '_':
      zoomBy(1 / ZOOM_STEP)
      break
    case '0':
      zoomTo(1)
      break
    case 'f':
    case 'F':
      fitToViewport()
      break
    default:
      return
  }
  e.preventDefault()
}

/** New markup is a new drawing — re-measure and start from a readable size. */
watch(
  () => sanitized.value.markup,
  async () => {
    await nextTick()
    measure()
    fitToViewport()
  },
  { immediate: true }
)

/**
 * Docking a panel changes its size constantly, and a fit computed against the
 * old rectangle is the "too small to read" bug all over again. Bound to the
 * element rather than `onMounted`: the viewport only exists once there is
 * markup, which for mermaid is well after mount.
 */
let observer: ResizeObserver | null = null

watch(viewportEl, (vp) => {
  observer?.disconnect()
  observer = null
  if (!vp) return
  observer = new ResizeObserver(() => {
    if (userAdjusted) clampPan()
    else fitToViewport()
  })
  observer.observe(vp)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>
