// =============================================================================
// previewScreenshot — capture the live dev-server preview for agent readback (WS18-3).
// =============================================================================
// Capture only. The byte-budget/encode/temp-write transport is shared with the
// artifact self-review path (screenshotEncoding) so there is exactly one place
// that decides how a screenshot is shrunk to fit a model turn.
//
// Three scopes:
//   • selector  — clip to an element's content box (via DOM.getBoxModel)
//   • fullPage  — the whole scrollable document (via Page.getLayoutMetrics)
//   • viewport  — what is currently on screen (default)
//
// selector and fullPage set `captureBeyondViewport` so content below the fold
// is painted rather than coming back blank — the exact failure a naive viewport
// capture hits for an element the user has scrolled past.
// =============================================================================

import { getPreviewSessionManager } from './PreviewSessionManager'
import {
  encodeScreenshotWithinBudget,
  writeScreenshotTempCopy,
  type EncodedScreenshot
} from '../services/artifacts/screenshotEncoding'

/** Every CDP round-trip is raced against this — a view Chromium won't paint never resolves. */
const CDP_TIMEOUT_MS = 10_000
/** Ceiling on a full-page capture — a runaway page must not produce a 40k-tall PNG. */
const MAX_CAPTURE_HEIGHT = 4000

export type PreviewScreenshotScope = 'viewport' | 'fullPage' | 'selector'

export interface PreviewScreenshotResult extends EncodedScreenshot {
  /** Temp-file copy, so a vision-less model (or the user) can still reach it. */
  path: string
  scope: PreviewScreenshotScope
  selector?: string
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Screenshot the preview session `sessionId`. Throws with an actionable message
 * on every failure path — the tool layer turns the message into the model's
 * tool result verbatim, so it must say what to do next, not just what broke.
 */
export async function capturePreviewScreenshot(
  sessionId: string,
  opts: { selector?: string; fullPage?: boolean }
): Promise<PreviewScreenshotResult> {
  const manager = getPreviewSessionManager()
  const send = <T = unknown>(method: string, params?: object): Promise<T> =>
    withTimeout(manager.sendCommand<T>(sessionId, method, params), CDP_TIMEOUT_MS, method)

  let clip: (Rect & { scale: number }) | undefined
  let beyondViewport = false
  let scope: PreviewScreenshotScope = 'viewport'

  if (opts.selector) {
    scope = 'selector'
    beyondViewport = true
    // DOM must be enabled before querySelector; idempotent, so a redundant
    // enable from the picker or insights bridge is harmless.
    await send('DOM.enable').catch(() => undefined)
    const { root } = await send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 })
    const { nodeId } = await send<{ nodeId: number }>('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: opts.selector
    })
    if (!nodeId) {
      throw new Error(
        `No element matches selector ${JSON.stringify(opts.selector)} on the current page. ` +
          'Check the selector, or screenshot without one to capture the whole viewport.'
      )
    }
    const box = await send<{ model?: { content: number[] } }>('DOM.getBoxModel', { nodeId })
    const rect = quadToRect(box.model?.content ?? [])
    if (rect.width <= 0 || rect.height <= 0) {
      throw new Error(
        `Element ${JSON.stringify(opts.selector)} has zero size (it may be hidden or ` +
          'display:none) — there is nothing to screenshot.'
      )
    }
    clip = { ...rect, scale: 1 }
  } else if (opts.fullPage) {
    scope = 'fullPage'
    beyondViewport = true
    const metrics = await send<{ cssContentSize?: { width: number; height: number } }>(
      'Page.getLayoutMetrics'
    )
    const width = Math.round(metrics.cssContentSize?.width ?? 0)
    const height = Math.min(Math.round(metrics.cssContentSize?.height ?? 0), MAX_CAPTURE_HEIGHT)
    if (width > 0 && height > 0) clip = { x: 0, y: 0, width, height, scale: 1 }
  }

  const shot = await send<{ data?: string }>('Page.captureScreenshot', {
    format: 'png',
    ...(clip ? { clip } : {}),
    captureBeyondViewport: beyondViewport,
    fromSurface: true
  })
  if (!shot?.data) throw new Error('Chromium returned an empty screenshot.')

  const encoded = encodeScreenshotWithinBudget(shot.data)
  const path = await writeScreenshotTempCopy(
    'kleron-preview-screenshots',
    `preview-${sessionId.slice(0, 8)}`,
    encoded
  )

  return { ...encoded, path, scope, ...(opts.selector ? { selector: opts.selector } : {}) }
}

/**
 * Smallest axis-aligned box enclosing a CDP content quad (flat
 * [x1,y1,x2,y2,x3,y3,x4,y4]). Mirrors cdp-wrappers' quadToRect — inlined to keep
 * this module free of the picker's typed-wrapper surface.
 */
function quadToRect(quad: number[]): Rect {
  if (quad.length < 8) return { x: 0, y: 0, width: 0, height: 0 }
  const xs = [quad[0], quad[2], quad[4], quad[6]]
  const ys = [quad[1], quad[3], quad[5], quad[7]]
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms.`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer)) as Promise<T>
}
