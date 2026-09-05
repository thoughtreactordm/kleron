/**
 * WS20-1 — dev-only chat perf instrumentation.
 *
 * Thin wrapper over performance.mark/measure so hot call sites stay one-liners:
 *
 *   const end = perfSpan('chat:appendPart')
 *   ...work...
 *   end()
 *
 * Gating: compiled out of production entirely (`import.meta.env.DEV` guards
 * every entry point, so the bodies are dead code in prod builds) and OFF by
 * default in dev. Enable from the devtools console with
 *
 *   __kleronPerfMarks.enable()      // persists via localStorage
 *   __kleronPerfMarks.disable()
 *
 * When enabled, every span emits a `kleron:<name>` PerformanceMeasure (visible
 * in the DevTools Performance panel) and feeds an aggregate that is flushed as
 * a compact console.table ~1s after the last measurement — so a streaming
 * burst of appendPart calls logs one summary row, not thousands of lines.
 */

interface SpanStats {
  count: number
  totalMs: number
  maxMs: number
  lastMs: number
}

const STORAGE_KEY = 'kleron.perfMarks'

let enabled = false
if (import.meta.env.DEV) {
  try {
    enabled = localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    enabled = false
  }
}

const stats = new Map<string, SpanStats>()
let flushTimer: ReturnType<typeof setTimeout> | null = null

function flush(): void {
  flushTimer = null
  if (stats.size === 0) return
  const rows = [...stats.entries()].map(([name, s]) => ({
    span: name,
    count: s.count,
    'total ms': Number(s.totalMs.toFixed(1)),
    'mean ms': Number((s.totalMs / s.count).toFixed(2)),
    'max ms': Number(s.maxMs.toFixed(2)),
    'last ms': Number(s.lastMs.toFixed(2))
  }))
  console.table(rows)
  stats.clear()
}

function record(name: string, durationMs: number): void {
  const s = stats.get(name)
  if (s) {
    s.count += 1
    s.totalMs += durationMs
    s.maxMs = Math.max(s.maxMs, durationMs)
    s.lastMs = durationMs
  } else {
    stats.set(name, { count: 1, totalMs: durationMs, maxMs: durationMs, lastMs: durationMs })
  }
  if (flushTimer === null) flushTimer = setTimeout(flush, 1000)
}

const noop = (): void => {}

/** True when instrumentation is live (dev build + runtime toggle). */
export function perfMarksEnabled(): boolean {
  return import.meta.env.DEV && enabled
}

/**
 * Start a timed span. Returns the closer; call it when the span ends. Returns
 * a shared noop unless instrumentation is enabled, so disabled cost is one
 * boolean check per call.
 */
export function perfSpan(name: string): () => void {
  if (!import.meta.env.DEV || !enabled) return noop
  const start = performance.now()
  performance.mark(`kleron:${name}:start`)
  return () => {
    const end = performance.now()
    performance.measure(`kleron:${name}`, { start, end })
    record(name, end - start)
  }
}

/**
 * Measure from now until the browser has painted the pending update — a
 * double requestAnimationFrame closes the span after the next frame has been
 * committed. Used for "render start → after-render settle" timings.
 */
export function perfSpanUntilPaint(name: string): void {
  if (!import.meta.env.DEV || !enabled) return
  const end = perfSpan(name)
  requestAnimationFrame(() => requestAnimationFrame(end))
}

if (import.meta.env.DEV) {
  ;(window as unknown as Record<string, unknown>).__kleronPerfMarks = {
    enable(): void {
      enabled = true
      try {
        localStorage.setItem(STORAGE_KEY, '1')
      } catch {
        /* storage unavailable — session-only toggle */
      }
      console.info('[perfMarks] enabled — chat timing spans will be console.table’d')
    },
    disable(): void {
      enabled = false
      try {
        localStorage.removeItem(STORAGE_KEY)
      } catch {
        /* storage unavailable */
      }
      console.info('[perfMarks] disabled')
    },
    flush
  }
}
