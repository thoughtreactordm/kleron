// Retention screenshots for a preview session: the last known good frame the
// BUILD crashed state renders after the dev server dies.

import type { InternalPreviewSessionRecord } from './previewSessionRecord'

/**
 * Interval between automatic `Page.captureScreenshot` calls while a session is
 * in the `ready` state. The most-recent screenshot is retained as
 * `retainedScreenshotDataUri` so that the BUILD crashed state can render the last
 * known good view of the user's app after the dev server dies. Tuned
 * conservatively — the CDP screenshot round-trip is ~50ms and we don't need
 * high fidelity here; this is a retention buffer, not a live feed.
 */
const SCREENSHOT_CAPTURE_INTERVAL_MS = 5_000

/**
 * Begin the retention screenshot loop for a session. Captures one frame
 * immediately (so even a session that crashes within the first interval
 * still has something to render) and then on a fixed interval for as long
 * as the session stays `ready`. Idempotent — calling twice is a no-op so
 * sleep/wake transitions don't stack intervals.
 *
 * The capture itself uses `Page.captureScreenshot` as JPEG at quality 60:
 * this is a last-known-good snapshot for a crashed-state placeholder, not
 * a live feed, and a small payload keeps the IPC + store footprint sane.
 */
export function startScreenshotCapture(record: InternalPreviewSessionRecord): void {
  if (record.screenshotInterval) return
  // Fire the first capture immediately and then on interval. Both share the
  // same helper so any error handling stays in one place.
  void captureRetentionScreenshot(record)
  record.screenshotInterval = setInterval(() => {
    void captureRetentionScreenshot(record)
  }, SCREENSHOT_CAPTURE_INTERVAL_MS)
}

/** Clear the screenshot capture interval. Idempotent. */
export function stopScreenshotCapture(record: InternalPreviewSessionRecord): void {
  if (record.screenshotInterval) {
    clearInterval(record.screenshotInterval)
    record.screenshotInterval = null
  }
}

/**
 * One-shot CDP screenshot into `record.retainedScreenshotDataUri`. Emits
 * nothing: the frame is read on demand (getRetainedScreenshot), so an idle
 * preview costs no IPC. All failures are swallowed — the capture loop is
 * best-effort and must never crash the session it's supposed to be
 * safeguarding.
 *
 * Skipped while the view is hidden or unmeasured: a hidden view has no
 * fresh frame to give (the last visible one is what the crashed state
 * wants), and Chromium may not produce one, leaving the CDP call to hang.
 */
export async function captureRetentionScreenshot(
  record: InternalPreviewSessionRecord
): Promise<void> {
  const view = record.view
  const { session } = record
  if (!view || view.webContents.isDestroyed()) return
  if (!view.webContents.debugger.isAttached()) return
  if (session.status !== 'ready') return
  if (!record.lastVisible || !record.lastBounds?.width || !record.lastBounds.height) return
  try {
    const result = (await view.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 60
    })) as { data: string }
    if (!result?.data) return
    // Re-check status before committing — the loop may have fired during a
    // stop() that's mid-teardown, in which case we drop the frame.
    if (session.status !== 'ready') return
    record.retainedScreenshotDataUri = `data:image/jpeg;base64,${result.data}`
  } catch {
    // Capture can fail for benign reasons (page navigating, debugger
    // disconnecting mid-call). Keep the previous frame and try again next
    // tick — if the session truly died, the PTY exit handler will stop the
    // interval and flip us to `crashed` shortly.
  }
}
