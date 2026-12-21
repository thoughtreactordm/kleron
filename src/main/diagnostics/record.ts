// =============================================================================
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
