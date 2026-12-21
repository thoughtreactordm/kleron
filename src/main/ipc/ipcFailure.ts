// ipcFailure — records IPC refusals the central recorder misses (shapes without `error`, handler-side drops), once per cause under `<family>:refused`.
import { createRepeatCollapser, serializeError, truncateText } from '@shared/diagnostics'
import type { DiagLevel } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'

export const IPC_REFUSAL_REPEAT_WINDOW_MS = 60_000

const refusals = createRepeatCollapser(IPC_REFUSAL_REPEAT_WINDOW_MS)

function refusalText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  const message = (err as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : truncateText(err, 300)
}

export function recordIpcRefusal(
  family: string,
  channel: string,
  err: unknown,
  data?: Record<string, unknown>,
  level: DiagLevel = 'warn'
): void {
  const message = truncateText(refusalText(err), 300)
  const { report, repeats } = refusals(`${family}\u0000${channel}\u0000${message}`, Date.now())
  if (!report) return
  recordDiagnostic({
    level,
    tag: `${family}:refused`,
    msg: `${channel} refused`,
    data: {
      channel,
      ...(data ?? {}),
      ...(repeats ? { repeats } : {}),
      ...(err instanceof Error ? { error: serializeError(err) } : { reason: message })
    }
  })
}

export function ipcRefused<T>(
  family: string,
  channel: string,
  result: T,
  err: unknown,
  data?: Record<string, unknown>,
  level: DiagLevel = 'warn'
): T {
  recordIpcRefusal(family, channel, err, data, level)
  return result
}
