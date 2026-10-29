// The `events` topic (spec-familiar-summary S2, §4.1): a run's timeline grows
// one row per agent event, which can be dozens a second. Each run sends at most
// one `{ runId, seq }` per window, leading and trailing, so the first line
// shows at once and the last is never held back.

/** About four a second per run. */
export const EVENTS_TOPIC_INTERVAL_MS = 250

export interface EventsTopic {
  push(runId: string, seq: number): void
  dispose(): void
}

export function eventsTopic(
  emit: (runId: string, seq: number) => void,
  intervalMs = EVENTS_TOPIC_INTERVAL_MS
): EventsTopic {
  /** Runs inside a window, and the newest seq held back in it (null: none). */
  const windows = new Map<string, { timer: ReturnType<typeof setTimeout>; held: number | null }>()

  const open = (runId: string): void => {
    const timer = setTimeout(() => {
      const held = windows.get(runId)?.held ?? null
      windows.delete(runId)
      if (held === null) return
      emit(runId, held)
      open(runId)
    }, intervalMs)
    windows.set(runId, { timer, held: null })
  }

  return {
    push(runId, seq) {
      const window = windows.get(runId)
      if (window) {
        window.held = Math.max(window.held ?? 0, seq)
        return
      }
      emit(runId, seq)
      open(runId)
    },
    dispose() {
      for (const { timer } of windows.values()) clearTimeout(timer)
      windows.clear()
    }
  }
}
