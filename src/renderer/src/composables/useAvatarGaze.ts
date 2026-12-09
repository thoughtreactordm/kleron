/**
 * Shared 2.5D cursor-gaze tracker for FamiliarAvatar hosts.
 *
 * Keeps a single window `pointermove` listener and one `requestAnimationFrame`
 * loop across all opted-in avatars, updating `--lx`, `--ly`, and `--near` CSS
 * variables on each `.fam-host`. The rAF loop stops completely as soon as every
 * avatar settles back to rest (0% CPU when idle). Respects `familiar.avatarGaze`
 * and `prefers-reduced-motion`.
 */
import { getActivePinia } from 'pinia'
import { onUnmounted, watch, type Ref } from 'vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { useSettingsStore } from '@renderer/stores/settings'

interface GazeEntry {
  el: HTMLElement
  getRadius: () => number
  getExpression: () => FamiliarExpression
  lx: number
  ly: number
  near: number
}

const SLEEP_DAMP = 0.12
const LERP_K = 0.16
const EPSILON = 0.002

const entries = new Set<GazeEntry>()
const pointer = { x: -9999, y: -9999, active: false }
let rafId: number | null = null
let listening = false

function isReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function isGazeEnabled(): boolean {
  if (isReducedMotion()) return false
  const pinia = getActivePinia()
  if (!pinia) return true
  return useSettingsStore(pinia).get('familiar.avatarGaze') !== false
}

function wake(): void {
  if (
    rafId !== null ||
    typeof window === 'undefined' ||
    typeof window.requestAnimationFrame !== 'function'
  ) {
    return
  }
  rafId = window.requestAnimationFrame(step)
}

function applyZero(entry: GazeEntry): void {
  entry.lx = 0
  entry.ly = 0
  entry.near = 0
  entry.el.style.setProperty('--lx', '0')
  entry.el.style.setProperty('--ly', '0')
  entry.el.style.setProperty('--near', '0')
  entry.el.querySelector('svg.fam')?.classList.remove('gazing')
}

function step(): void {
  rafId = null
  const enabled = isGazeEnabled()
  let moving = false

  for (const entry of entries) {
    let tx = 0
    let ty = 0
    let tNear = 0

    if (enabled && pointer.active) {
      const radius = entry.getRadius()
      if (radius > 0) {
        const rect = entry.el.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) {
          const cx = rect.left + rect.width * 0.5
          const cy = rect.top + rect.height * 0.5
          const dx = pointer.x - cx
          const dy = pointer.y - cy
          const dist = Math.hypot(dx, dy)
          if (dist < radius) {
            const raw = 1 - dist / radius
            const weight = raw * (2 - raw)
            const sleepDamp = entry.getExpression() === 'asleep' ? SLEEP_DAMP : 1
            const normDist = Math.max(dist, 1)
            const mag = Math.min(dist / (radius * 0.45), 1) * weight * sleepDamp
            tx = (dx / normDist) * mag
            ty = (dy / normDist) * mag
            tNear = weight * sleepDamp
          }
        }
      }
    }

    entry.lx += (tx - entry.lx) * LERP_K
    entry.ly += (ty - entry.ly) * LERP_K
    entry.near += (tNear - entry.near) * LERP_K

    if (Math.abs(entry.lx) < EPSILON && Math.abs(tx) < EPSILON) entry.lx = 0
    if (Math.abs(entry.ly) < EPSILON && Math.abs(ty) < EPSILON) entry.ly = 0
    if (Math.abs(entry.near) < EPSILON && Math.abs(tNear) < EPSILON) entry.near = 0

    if (
      Math.abs(tx - entry.lx) > EPSILON ||
      Math.abs(ty - entry.ly) > EPSILON ||
      Math.abs(tNear - entry.near) > EPSILON
    ) {
      moving = true
    }

    entry.el.style.setProperty('--lx', entry.lx.toFixed(3))
    entry.el.style.setProperty('--ly', entry.ly.toFixed(3))
    entry.el.style.setProperty('--near', entry.near.toFixed(3))
    entry.el.querySelector('svg.fam')?.classList.toggle('gazing', entry.near > 0.25)
  }

  if (moving && entries.size > 0) {
    rafId = window.requestAnimationFrame(step)
  }
}

function onPointerMove(ev: PointerEvent): void {
  pointer.x = ev.clientX
  pointer.y = ev.clientY
  pointer.active = true
  wake()
}

function onPointerLeave(): void {
  pointer.active = false
  wake()
}

function attachListeners(): void {
  if (listening || typeof window === 'undefined') return
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('pointerleave', onPointerLeave)
  listening = true
}

function detachListeners(): void {
  if (!listening || typeof window === 'undefined') return
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerleave', onPointerLeave)
  listening = false
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
}

/**
 * Opt a FamiliarAvatar host element into 2.5D proximity cursor gaze.
 * Passing radius <= 0 (or disabled) keeps the host unregistered.
 */
export function useAvatarGaze(
  hostEl: Ref<HTMLElement | null>,
  options: {
    radius: () => number
    expression: () => FamiliarExpression
  }
): void {
  let active: GazeEntry | null = null

  const unregister = (): void => {
    if (!active) return
    applyZero(active)
    entries.delete(active)
    active = null
    if (entries.size === 0) detachListeners()
  }

  watch(
    [hostEl, options.radius],
    ([el, radius]) => {
      if (!el || radius <= 0) {
        unregister()
        return
      }
      if (active && active.el === el) {
        wake()
        return
      }
      unregister()
      active = {
        el,
        getRadius: options.radius,
        getExpression: options.expression,
        lx: 0,
        ly: 0,
        near: 0
      }
      entries.add(active)
      attachListeners()
      if (pointer.active) wake()
    },
    { immediate: true, flush: 'post' }
  )

  watch(options.expression, () => {
    if (active && pointer.active) wake()
  })

  watch(isGazeEnabled, () => {
    if (active) wake()
  })

  onUnmounted(unregister)
}
