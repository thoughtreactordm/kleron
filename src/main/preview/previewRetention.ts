// Retention screenshots for a preview session: the last known good frame the
// BUILD crashed state renders after the dev server dies.

import type { InternalPreviewSessionRecord } from './previewSessionRecord'

/**
 * Interval between automatic `Page.captureScreenshot` calls while a session is `ready`. The latest
 * frame is kept in `retainedScreenshotDataUri`, so the crashed state can show the last good view.
 * Tuned conservatively: a retention buffer, not a live feed.
 */
const SCREENSHOT_CAPTURE_INTERVAL_MS = 5_000

/**
 * Starts the retention loop: one capture now, then one per interval while the session stays
 * `ready`. Idempotent, so sleep/wake transitions don't stack intervals. Captures are JPEG at
 * quality 60 to keep the IPC and store footprint small.
 */
export function startScreenshotCapture(record: InternalPreviewSessionRecord): void {
  if (record.screenshotInterval) return
  void captureRetentionScreenshot(record)
  record.screenshotInterval = setInterval(() => {
    void captureRetentionScreenshot(record)
  }, SCREENSHOT_CAPTURE_INTERVAL_MS)
}

export function stopScreenshotCapture(record: InternalPreviewSessionRecord): void {
  if (record.screenshotInterval) {
    clearInterval(record.screenshotInterval)
    record.screenshotInterval = null
  }
}

/**
 * One-shot CDP screenshot into `record.retainedScreenshotDataUri`, emitting nothing. All failures
 * are swallowed, since the loop must never crash the session it safeguards. Skipped while the view
 * is hidden or unmeasured, where the CDP call could hang.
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
    // Capture can fail benignly (page navigating, debugger disconnecting). Keep the previous
    // frame; if the session truly died, the PTY exit handler stops the interval and flips the
    // session to `crashed`.
  }
}
