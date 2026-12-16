/**
 * The four `sendSync` channels (spec-kleron-remote §3.3).
 *
 * HTTP has no synchronous call and the renderer reads two of these at module
 * init, before anything can be awaited, so each one is answered here rather
 * than on the wire. This is the whole of the "no async escape" problem; it is
 * four channels, and none of them needs the desktop.
 */
import type { IpcSendSyncChannel } from '@shared/ipc/contract'

/** What a remote client answers, with why in each case. */
export const REMOTE_SYNC_ANSWERS: { [C in IpcSendSyncChannel]: unknown } = {
  /**
   * Only xterm's `windowsPty` option reads this, and the mobile shell mounts no
   * terminal (D10), so any value does. 0 is what a non-Windows desktop reports.
   */
  'platform:windowsBuild': 0,
  /**
   * The renderer's diagnostics installer reads this before it decides whether
   * to run its dock health probes. The phone keeps its own diagnostics off: the
   * probes check a desktop dock that isn't there, and a phone's reports would
   * land in the desktop's `diagnostics.jsonl` tagged as if they came from it.
   */
  'diagnostics:enabled': false,
  /**
   * A diagnostics write whose boolean return is advisory. The shim re-sends it
   * as an ordinary async `send` and answers `true` — see `createRemoteIpc`.
   */
  'diag:reportSync': true,
  /**
   * A settings write, and `store:` is denied to every device (D15), so this
   * never leaves the phone. Its one caller (`stores/wellbeing.ts:427`) is a
   * best-effort flush inside a `try`/`catch`, and a phone's own focus time is
   * not the desktop's wellbeing record anyway.
   */
  'store:setSync': { ok: false, error: 'Not available remotely' }
}
