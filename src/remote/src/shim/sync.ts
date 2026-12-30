/**
 * The `sendSync` channels (spec-kleron-remote §3.3).
 *
 * HTTP has no synchronous call and the renderer reads three of these at module
 * init, before anything can be awaited, so each one is answered here rather
 * than on the wire. This is the whole of the "no async escape" problem; it is
 * six channels, and none of them needs the desktop.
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
   * probes check a desktop dock that isn't there, and there is nowhere for a
   * phone's reports to go (see `diag:reportSync` below, and `REMOTE_SEND`).
   */
  'diagnostics:enabled': false,
  /**
   * Read in `src/preload/index.ts` at module init, so it has to be answered
   * here or the bridge never finishes building. A phone has no native window
   * to see through: no vibrancy on a WebView, no acrylic, no compositor. The
   * theme's glass layers then render as their opaque fallback, which is what
   * a desktop with `support: 'unsupported'` shows too (0.30.0's theme polish).
   */
  'window:glassBacking': { seeThrough: false, support: 'unsupported' },
  /**
   * A diagnostics write whose boolean return is advisory, and the only one of
   * the four that answers with a small lie: nothing is written anywhere.
   *
   * It used to be re-sent as an async `diag:report`. That is gone with
   * `REMOTE_SEND`, which explains why: the desktop's handler stamps a report
   * with the sending window, the gateway has no window, and so the call threw.
   * Answering `true` keeps the advisory contract its callers expect; when a
   * phone's diagnostics get somewhere to go, this is where it reconnects.
   */
  'diag:reportSync': true,
  /**
   * A settings write, and `store:` is denied to every device (D15), so this
   * never leaves the phone. Its one caller (`stores/wellbeing.ts:427`) is a
   * best-effort flush inside a `try`/`catch`, and a phone's own focus time is
   * not the desktop's wellbeing record anyway.
   */
  'store:setSync': { ok: false, error: 'Not available remotely' },
  /**
   * The Browser panel's native view (0.30.0's Preview rebrand), which the
   * mobile shell never mounts — and `preview:` is denied to every device
   * (D15). `false` is what the desktop answers when no view matched the id,
   * and its one caller only uses the result to decide whether it has to fall
   * back to the async path.
   */
  'preview:setVisibleSync': false
}
