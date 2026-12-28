// Main's one way into the diagnostics log: never throws, and buffers until the sink is installed.
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import type { DiagRecordInput } from './DiagnosticsLog'

export type MainDiagRecord = Omit<DiagRecordInput, 'src'> & { src?: DiagRecordInput['src'] }

type Sink = (input: DiagRecordInput) => void

export const PENDING_RECORDS_MAX = 200

let sink: Sink | null = null
const pending: DiagRecordInput[] = []

export function recordDiagnostic(input: MainDiagRecord): boolean {
  try {
    const entry: DiagRecordInput = { ...input, src: input.src ?? 'main' }
    if (sink) {
      sink(entry)
      return true
    }
    pending.push({ ...entry, ts: entry.ts ?? new Date().toISOString() })
    if (pending.length > PENDING_RECORDS_MAX)
      pending.splice(0, pending.length - PENDING_RECORDS_MAX)
    return false
  } catch {
    return false
  }
}

export function setDiagnosticsSink(next: Sink | null): void {
  sink = next
  if (!next) return
  for (const entry of pending.splice(0)) {
    try {
      next(entry)
    } catch {
      // the sink rejected one buffered entry; the rest still get their chance
    }
  }
}

/**
 * Records best-effort steps that failed and used their fallback, at debug.
 * Repeats of one `context` fold for a minute.
 */
export function createDropRecorder(
  tag: string,
  msg = 'a best-effort probe failed; using the fallback'
): (context: string, err?: unknown, data?: Record<string, unknown>) => void {
  const collapse = createRepeatCollapser(60_000)
  return (context, err, data) => {
    const { report, repeats } = collapse(context, Date.now())
    if (!report) return
    recordDiagnostic({
      level: 'debug',
      tag,
      msg,
      data: {
        context,
        ...data,
        ...(repeats ? { repeats } : {}),
        ...(err !== undefined ? { error: serializeError(err) } : {})
      }
    })
  }
}
