import { computed, onUnmounted, ref, type CSSProperties, type ComputedRef, type Ref } from 'vue'

export interface PopoverSize {
  width: number
  height: number
}

export type PopoverResizeEdge = 'top' | 'bottom' | 'left' | 'right' | 'top-right' | 'top-left'

export interface UsePopoverResizeOptions {
  storageKey: string
  defaultSize: PopoverSize
  minSize: PopoverSize
  /** Margin kept clear of the viewport edges when clamping max size. */
  viewportMargin?: { x: number; y: number }
}

export interface UsePopoverResizeResult {
  size: Ref<PopoverSize>
  resizing: Ref<boolean>
  style: ComputedRef<CSSProperties>
  startResize: (edge: PopoverResizeEdge, event: PointerEvent) => void
  resetSize: () => void
}

const DEFAULT_MARGIN = { x: 96, y: 64 }

export function clampPopoverSize(
  size: PopoverSize,
  minSize: PopoverSize,
  viewport: { width: number; height: number },
  margin = DEFAULT_MARGIN
): PopoverSize {
  const maxWidth = Math.max(minSize.width, viewport.width - margin.x)
  const maxHeight = Math.max(minSize.height, viewport.height - margin.y)
  return {
    width: Math.round(Math.min(maxWidth, Math.max(minSize.width, size.width))),
    height: Math.round(Math.min(maxHeight, Math.max(minSize.height, size.height)))
  }
}

export function readStoredPopoverSize(storageKey: string): PopoverSize | null {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as PopoverSize).width === 'number' &&
      typeof (parsed as PopoverSize).height === 'number' &&
      Number.isFinite((parsed as PopoverSize).width) &&
      Number.isFinite((parsed as PopoverSize).height)
    ) {
      return { width: (parsed as PopoverSize).width, height: (parsed as PopoverSize).height }
    }
  } catch {
    // Storage may be unavailable or hold corrupt JSON; fall back to default size.
  }
  return null
}

function writeStoredPopoverSize(storageKey: string, size: PopoverSize): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(size))
  } catch {
    // Storage quota / restricted context; keep in-memory size only.
  }
}

function currentViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1440, height: 900 }
  return { width: window.innerWidth, height: window.innerHeight }
}

/**
 * Drag-to-resize state for a floating popover, clamped to viewport bounds and
 * persisted in localStorage.
 */
export function usePopoverResize(options: UsePopoverResizeOptions): UsePopoverResizeResult {
  const margin = options.viewportMargin ?? DEFAULT_MARGIN
  const initial = readStoredPopoverSize(options.storageKey) ?? options.defaultSize
  const size = ref<PopoverSize>(
    clampPopoverSize(initial, options.minSize, currentViewport(), margin)
  )
  const resizing = ref(false)

  let activeCleanup: (() => void) | null = null

  function stopActive(): void {
    activeCleanup?.()
    activeCleanup = null
    resizing.value = false
  }

  function startResize(edge: PopoverResizeEdge, event: PointerEvent): void {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    stopActive()

    const target = event.currentTarget as HTMLElement | null
    const pointerId = event.pointerId
    target?.setPointerCapture?.(pointerId)

    const startX = event.clientX
    const startY = event.clientY
    const startWidth = size.value.width
    const startHeight = size.value.height

    const dxSign = edge.includes('right') ? 1 : edge.includes('left') ? -1 : 0
    const dySign = edge.includes('bottom') ? 1 : edge.includes('top') ? -1 : 0

    resizing.value = true

    const onMove = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return
      const next: PopoverSize = {
        width: startWidth + dxSign * (moveEvent.clientX - startX),
        height: startHeight + dySign * (moveEvent.clientY - startY)
      }
      size.value = clampPopoverSize(next, options.minSize, currentViewport(), margin)
    }

    const onEnd = (endEvent: PointerEvent): void => {
      if (endEvent.pointerId !== pointerId) return
      writeStoredPopoverSize(options.storageKey, size.value)
      stopActive()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)

    activeCleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      if (target?.hasPointerCapture?.(pointerId)) {
        target.releasePointerCapture(pointerId)
      }
    }
  }

  function resetSize(): void {
    size.value = clampPopoverSize(options.defaultSize, options.minSize, currentViewport(), margin)
    writeStoredPopoverSize(options.storageKey, size.value)
  }

  onUnmounted(stopActive)

  const style = computed<CSSProperties>(() => ({
    width: `${size.value.width}px`,
    height: `${size.value.height}px`
  }))

  return { size, resizing, style, startResize, resetSize }
}
