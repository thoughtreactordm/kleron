import type { SettingsSchema } from '@shared/settings/schema'

/**
 * Where the toaster sits when native views cover part of the window
 * (spec-notifications §3.5, N8).
 *
 * Preview and Artifact `WebContentsView`s paint above the DOM, so a toast
 * under one is invisible. The toaster moves to the first corner none of them
 * covers; freezing the overlapped view is the fallback for when all are covered.
 */
export type ToastPosition = SettingsSchema['notifications.toastPosition']

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** The toaster's `sm:w-96` plus its `-4` inset from the window edge, rounded up. */
const TOAST_REGION_WIDTH = 400
/** Toasts stack, so the region they can fill is taller than one toast. */
const TOAST_REGION_HEIGHT_FRACTION = 1 / 3

function mirrorHorizontal(position: ToastPosition): ToastPosition {
  return position.replace(/left|right/, (side) =>
    side === 'left' ? 'right' : 'left'
  ) as ToastPosition
}

function mirrorVertical(position: ToastPosition): ToastPosition {
  return position.replace(/top|bottom/, (edge) =>
    edge === 'top' ? 'bottom' : 'top'
  ) as ToastPosition
}

/**
 * Preferred, mirrored left ↔ right, mirrored top ↔ bottom, then diagonal.
 * A centred position has no horizontal mirror, so it yields two candidates.
 */
export function toastPositionCandidates(preferred: ToastPosition): ToastPosition[] {
  const horizontal = mirrorHorizontal(preferred)
  const vertical = mirrorVertical(preferred)
  return [...new Set([preferred, horizontal, vertical, mirrorVertical(horizontal)])]
}

/** The screen area a stack of toasts at `position` can occupy. */
export function toastRegion(
  position: ToastPosition,
  viewport: { width: number; height: number }
): Rect {
  const width = Math.min(TOAST_REGION_WIDTH, viewport.width)
  const height = viewport.height * TOAST_REGION_HEIGHT_FRACTION
  const x = position.endsWith('left')
    ? 0
    : position.endsWith('right')
      ? viewport.width - width
      : (viewport.width - width) / 2
  const y = position.startsWith('top') ? 0 : viewport.height - height
  return { x, y, width, height }
}

/** Overlap with positive area: rectangles that only share an edge don't intersect. */
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * The first candidate corner whose toast region clears every covered rect.
 * When none does, the preferred corner stands and the overlapped view freezes.
 */
export function chooseToastPosition(
  preferred: ToastPosition,
  covered: readonly Rect[],
  viewport: { width: number; height: number }
): ToastPosition {
  if (covered.length === 0) return preferred
  const free = toastPositionCandidates(preferred).find((position) => {
    const region = toastRegion(position, viewport)
    return !covered.some((rect) => rectsIntersect(region, rect))
  })
  return free ?? preferred
}
