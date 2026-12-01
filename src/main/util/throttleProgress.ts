// Coalesce a high-frequency progress stream before it crosses IPC.
//
// Download sources (Ollama's /api/pull NDJSON, https `data` events) report
// once per network chunk — hundreds to thousands of times a second on a fast
// link. Forwarding each one makes the renderer re-render and re-lay-out the
// progress UI per chunk, which tanks the whole window. This passes through
// at most one update per `intervalMs`, except that a change in `key` (e.g. a
// new pull phase) always goes through immediately so phase labels never
// lag. Call `flush()` when the stream ends to deliver the final held update,
// or pass `trailing` for a stream with no end (pointer hover): the held update
// then goes out on its own once the interval has passed.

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
