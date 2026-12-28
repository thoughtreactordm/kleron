// Caps progress updates to one per `intervalMs` before they cross IPC, since per-chunk updates
// re-lay-out the whole window. A change in `key` (e.g. a new pull phase) always goes through at
// once. Call `flush()` at stream end, or pass `trailing` for an open-ended stream.

export interface ProgressThrottle<T> {
  push(p: T): void
  flush(): void
}

export function throttleProgress<T>(
  emit: (p: T) => void,
  opts: { intervalMs?: number; key?: (p: T) => unknown; trailing?: boolean } = {}
): ProgressThrottle<T> {
  const intervalMs = opts.intervalMs ?? 100
  let lastAt = -Infinity
  let lastKey: unknown = undefined
  let pending: { p: T } | null = null
  let trailingTimer: ReturnType<typeof setTimeout> | null = null

  const send = (p: T, now: number): void => {
    pending = null
    if (trailingTimer) clearTimeout(trailingTimer)
    trailingTimer = null
    lastAt = now
    lastKey = opts.key?.(p)
    emit(p)
  }

  return {
    push(p) {
      const now = Date.now()
      if (now - lastAt >= intervalMs || (opts.key && opts.key(p) !== lastKey)) send(p, now)
      else {
        pending = { p }
        if (opts.trailing && !trailingTimer) {
          trailingTimer = setTimeout(
            () => {
              trailingTimer = null
              if (pending) send(pending.p, Date.now())
            },
            lastAt + intervalMs - now
          )
        }
      }
    },
    flush() {
      if (pending) send(pending.p, Date.now())
    }
  }
}
