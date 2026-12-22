// =============================================================================
// The cold-return veil (WS35-13, spec-hub H22)
// =============================================================================
// Entering a space whose grid isn't warm rebuilds the grid, which blocks the
// main thread for a few hundred ms. Instead of letting that freeze the camera
// mid-move, a veil styled like the boot splash goes up first: a blurred
// backdrop of the view being left, with a mark animation that runs on the
// compositor. The grid is mounted behind it, and the camera moves only once
// the grid has settled. Warm returns never veil.
//
// Kept free of Pinia and .vue imports so node-only unit tests can use it.
// =============================================================================

import { computed, ref, watch } from 'vue'
import type { SpaceId } from '@shared/spaces'
import { shownSpaceId } from './spaceScope'
import { atHub } from './hubState'

/** The veil is up (App.vue's `SpaceVeil`). Native views stay hidden under it. */
export const veilUp = ref(false)

/**
 * The space being left, kept visible under the veil so the blur shows it
 * rather than the half-built grid. Null when the view left is the Hub.
 */
export const heldSpaceId = ref<SpaceId | null>(null)

/** Duration of the warm space-to-space fade (matches `--animate-space-fade-in`). */
export const SPACE_FADE_MS = 120

/** The incoming space currently fading in on a warm switch, or null when idle. */
export const fadingSpaceId = ref<SpaceId | null>(null)

/** True while a warm space-to-space fade is running; native views wait for it to end. */
export const spaceFading = computed(() => fadingSpaceId.value !== null)

let fadeTimer: ReturnType<typeof setTimeout> | null = null

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function clearFadeTimer(): void {
  if (fadeTimer !== null) {
    clearTimeout(fadeTimer)
    fadeTimer = null
  }
}

/** Cancel any in-flight warm space-to-space fade immediately. */
export function clearSpaceFade(): void {
  clearFadeTimer()
  fadingSpaceId.value = null
}

// Run synchronously so `spaceFading` is already true before the layout store
// activates the incoming grid, preventing native views from flashing on frame 0.
watch(
  shownSpaceId,
  (next, prev) => {
    clearFadeTimer()
    if (!next || !prev || next === prev || atHub.value || veilUp.value || prefersReducedMotion()) {
      fadingSpaceId.value = null
      return
    }
    // Assign directly without passing through `null`, or sync watchers on
    // `spaceFading` briefly see `false` mid-switch and flash an outgoing view.
    fadingSpaceId.value = next
    fadeTimer = setTimeout(() => {
      fadeTimer = null
      fadingSpaceId.value = null
    }, SPACE_FADE_MS)
  },
  { flush: 'sync' }
)

watch(
  [atHub, veilUp],
  ([hub, veil]) => {
    if (hub || veil) clearSpaceFade()
  },
  { flush: 'sync' }
)

/** A frame later than this means a long task ran in between (the Long Tasks API's threshold). */
export const LONG_FRAME_MS = 50

/** The longest the veil waits for a grid before lifting anyway. */
export const SETTLE_CAP_MS = 2000

/** How long the veil takes to come up, so the switch starts only once it covers. */
export const VEIL_IN_MS = 100

/**
 * Resolves once `count` frames in a row arrive on time (no long task ran
 * between them), or after `maxMs`. A rAF that never fires (a hidden window)
 * falls back to the cap.
 */
export function calmFrames(count = 2, maxMs = SETTLE_CAP_MS): Promise<void> {
  return new Promise((resolve) => {
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      window.clearTimeout(cap)
      resolve()
    }
    const cap = window.setTimeout(finish, maxMs)
    let calm = 0
    let last = performance.now()
    const tick = (): void => {
      if (done) return
      const now = performance.now()
      calm = now - last <= LONG_FRAME_MS ? calm + 1 : 0
      last = now
      if (calm >= count) finish()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/** Resolves after `ms`, capped so a caller never waits forever. */
function within(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, ms)
    void promise.then(() => {
      window.clearTimeout(timer)
      resolve()
    })
  })
}

let inFlight: Promise<unknown> = Promise.resolve()

export interface VeiledSwitch {
  /** The space being left, held under the veil; null from the Hub. */
  from: SpaceId | null
  /** Shows the space (opening it when needed). Resolves false when it didn't. */
  enter: () => Promise<boolean>
  /** Resolves once the entered space's grid is shown and restored. */
  restored: () => Promise<void>
  /** Starts the camera transition, if any; called as the veil starts to lift. */
  reveal: () => void
  /** Optional superseding check: when true, abort cleanly without revealing. */
  cancelled?: () => boolean
}

/**
 * Run a cold switch under the veil: up, enter, wait for the grid to restore
 * and the main thread to go calm, then lift it while the camera moves. One at
 * a time: a second pick waits for the first to finish.
 */
export function runVeiledSwitch(step: VeiledSwitch): Promise<boolean> {
  const run = inFlight.then(async () => {
    if (step.cancelled?.()) return false
    heldSpaceId.value = step.from
    veilUp.value = true
    try {
      // The veil must be on screen before the rebuild blocks the main thread:
      // a CSS transition only runs on the compositor once it has started.
      await new Promise((resolve) => window.setTimeout(resolve, VEIL_IN_MS))
      if (step.cancelled?.()) return false
      if (!(await step.enter())) return false
      if (step.cancelled?.()) return false
      await within(step.restored(), SETTLE_CAP_MS)
      if (step.cancelled?.()) return false
      await calmFrames()
      if (step.cancelled?.()) return false
      step.reveal()
      return true
    } finally {
      heldSpaceId.value = null
      veilUp.value = false
    }
  })
  inFlight = run.catch(() => undefined)
  return run
}
