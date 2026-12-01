/**
 * Keyboard resizing for a `role="separator"` drag handle (the WAI-ARIA window
 * splitter pattern). Arrow keys step the value (Shift steps four times as far),
 * Home and End jump to the bounds. Returns the clamped next value, or null for a
 * key the separator doesn't handle.
 */
export function separatorKeyValue(
  e: KeyboardEvent,
  value: number,
  bounds: { min: number; max: number; step: number }
): number | null {
  const step = bounds.step * (e.shiftKey ? 4 : 1)
  let next: number
  switch (e.key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      next = value - step
      break
    case 'ArrowRight':
    case 'ArrowUp':
      next = value + step
      break
    case 'Home':
      next = bounds.min
      break
    case 'End':
      next = bounds.max
      break
    default:
      return null
  }
  return Math.min(bounds.max, Math.max(bounds.min, next))
}
