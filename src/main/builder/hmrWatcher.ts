// =============================================================================
// Phase X — WS-D — hmrWatcher
// =============================================================================
// Bridges WS-A's HMR signal stream into a Promise-based API for the
// apply-path state machine. Called during the `awaiting-hmr` state.
//
// The watcher subscribes to `PreviewSessionManager.onHmrSignal()` — WS-A
// writes to this stream via `emitHmrSignal()` from its Vite HMR websocket tap.
//
// Transition logic (OQ-3 resolution, 2026-04-09):
//   - `hmr-success` whose updatedFiles includes the edited file → HmrOutcome success
//   - `hmr-error` or `compile-error` → HmrOutcome error immediately
//   - Timeout → HmrOutcome timeout (treated as hmr-error for auto-revert)
//   - `hmr-start` is informational — keep waiting
//
// File matching: Vite may report relative paths; we match loosely with a
// path-suffix check. An empty `updatedFiles` array (full-reload HMR) also
// matches — the file was rebuilt as part of a full page reload.
//
// Reference: WS-D spec §The apply-path state machine, §Roll-back Semantics.
// =============================================================================

import * as nodePath from 'path'
import type { HmrOutcome } from '@shared/builder/types/proposeEdit'
import type { HmrSignal } from '@shared/builder/preview'
import type { PreviewSessionManager } from './PreviewSessionManager'

/**
 * Awaits an HMR outcome for `editedFile` within `timeoutMs`.
 *
 * Subscribes to `manager.onHmrSignal(sessionId, …)` and resolves on the first
 * signal that is conclusive for the edited file:
 *   - `hmr-success` with a matching file (or empty updatedFiles = full reload)
 *   - `hmr-error` or `compile-error` (any file — build-wide failures)
 *   - Timeout fires → `{ kind: 'timeout', waitedMs: timeoutMs }`
 *
 * The returned Promise never rejects; all failure modes become HmrOutcome values
 * so the state machine can handle them uniformly.
 */
export function awaitHmrOutcome(
  manager: PreviewSessionManager,
  sessionId: string,
  editedFile: string,
  timeoutMs: number
): Promise<HmrOutcome> {
  return new Promise<HmrOutcome>((resolve) => {
    const startMs = Date.now()
    let settled = false

    function settle(outcome: HmrOutcome): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unsubscribe()
      resolve(outcome)
    }

    const unsubscribe = manager.onHmrSignal(sessionId, (signal: HmrSignal) => {
      if (settled) return

      switch (signal.kind) {
        case 'hmr-start':
          // Informational — Vite has started a hot update. Keep waiting.
          break

        case 'hmr-success':
          // Resolve if the signal covers our file, or if updatedFiles is empty
          // (a full page reload that rebuilds everything).
          if (
            signal.updatedFiles.length === 0 ||
            matchesEditedFile(signal.updatedFiles, editedFile)
          ) {
            settle({ kind: 'success', durationMs: Date.now() - startMs })
          }
          // Otherwise: a different file updated — keep waiting for ours.
          break

        case 'hmr-error':
          settle({ kind: 'hmr-error', message: signal.message })
          break

        case 'compile-error':
          settle({
            kind: 'compile-error',
            message: signal.message,
            file: signal.file,
            line: signal.line
          })
          break
      }
    })

    const timer = setTimeout(() => {
      settle({ kind: 'timeout', waitedMs: timeoutMs })
    }, timeoutMs)
  })
}

/**
 * Returns true if any entry in `updatedFiles` (which may be relative or
 * absolute paths from Vite) refers to the same file as `editedFile`
 * (which is always an absolute path from WS-D).
 *
 * Strategy: normalise both sides and check suffix containment. Good enough
 * for v1 — precise cross-platform path resolution is a follow-up.
 */
function matchesEditedFile(updatedFiles: string[], editedFile: string): boolean {
  if (!editedFile) return true
  const normalEdit = nodePath.normalize(editedFile).replace(/\\/g, '/')
  return updatedFiles.some((f) => {
    const normalF = nodePath.normalize(f).replace(/\\/g, '/')
    return normalEdit.endsWith(normalF) || normalF.endsWith(normalEdit) || normalEdit === normalF
  })
}
