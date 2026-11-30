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
// Hang-proofing (WS18-3 follow-up): a raw `Page.captureScreenshot` against a
// WebContentsView Chromium has no reason to paint (the preview panel is hidden
// or occluded) does not fail — it never resolves. So every CDP call is raced
// against a timeout, and the common viewport path goes through the manager's
// *proven* capture (the same call its 5s retention loop makes) with a fall back
// to the last retained frame. The tool therefore always returns a real image
// within a few seconds instead of wedging the agent's turn.
// =============================================================================

import { getPreviewSessionManager } from './PreviewSessionManager'
import {
  encodeScreenshotWithinBudget,
  writeScreenshotTempCopy,
  type EncodedScreenshot
} from '../services/artifacts/screenshotEncoding'

/** Every CDP round-trip is raced against this — a view Chromium won't paint never resolves. */
const CDP_TIMEOUT_MS = 8000
/** Ceiling on a full-page capture — a runaway page must not produce a 40k-tall PNG. */
const MAX_CAPTURE_HEIGHT = 4000

export type PreviewScreenshotScope = 'viewport' | 'fullPage' | 'selector'

export interface PreviewScreenshotResult extends EncodedScreenshot {
  /** Temp-file copy, so a vision-less model (or the user) can still reach it. */
  path: string
  scope: PreviewScreenshotScope
  selector?: string
  /** True when the live capture failed and a recent retained frame was used instead. */
  fallback: boolean
  /** Plain-language caveat when the image is not what was asked for (E6). */
  note?: string
  /** Data URI (base64) of the encoded image — for surfacing the shot inline in chat. */
  dataUri: string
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
  const { base64: rawBase64, scope, fallback, note } = await rawCapture(sessionId, opts)

  const encoded = encodeScreenshotWithinBudget(rawBase64)
  const path = await writeScreenshotTempCopy(
    'kleron-preview-screenshots',
    `preview-${sessionId.slice(0, 8)}`,
    encoded
  )

  return {
    ...encoded,
    path,
    scope,
    fallback,
    ...(note ? { note } : {}),
    dataUri: `data:${encoded.mimeType};base64,${encoded.base64}`,
    ...(opts.selector ? { selector: opts.selector } : {})
  }
}

/** Produce a raw (png/jpeg) base64 frame + the scope it actually represents. */
async function rawCapture(
  sessionId: string,
  opts: { selector?: string; fullPage?: boolean }
): Promise<{
  base64: string
  scope: PreviewScreenshotScope
  fallback: boolean
  note?: string
}> {
  const manager = getPreviewSessionManager()
  const send = <T = unknown>(method: string, params?: object): Promise<T> =>
    withTimeout(manager.sendCommand<T>(sessionId, method, params), CDP_TIMEOUT_MS, method)

  // Selector: clip to the element's box. No retained-frame fallback — a viewport
  // frame is the wrong answer to "screenshot this element", so fail loudly.
  if (opts.selector) {
    const clip = await selectorClip(send, opts.selector)
    const png = await captureScreenshot(send, clip, true)
    return { base64: png, scope: 'selector', fallback: false }
  }

  // Full page: capture beyond the viewport, clipped to the content size. Degrade
  // to the retained viewport frame rather than wedging if the live capture stalls.
  if (opts.fullPage) {
    try {
      const clip = await fullPageClip(send)
      const png = await captureScreenshot(send, clip, true)
      return { base64: png, scope: 'fullPage', fallback: false }
    } catch {
      const frame = retainedFrame(manager, sessionId)
      if (frame) {
        return {
          base64: frame,
          scope: 'viewport',
          fallback: true,
          note:
            'The full-page capture failed or timed out, so this is NOT the full page: it is the ' +
            'last retained frame of the visible viewport only. Retry with the Preview panel in ' +
            'the foreground for a full-page shot.'
        }
      }
      throw new Error(
        'Could not capture the full page (the preview may be hidden or still painting). ' +
          'Bring the Preview panel to the foreground and retry.'
      )
    }
  }

  // Viewport (default): the manager's proven capture — the same call its 5s
  // retention loop makes — then the last retained frame if that stalls.
  const fresh = await withTimeout(
    manager.capturePage(sessionId),
    CDP_TIMEOUT_MS,
    'capturePage'
  ).catch(() => null) // stalled capture: fall back to the retained frame below
  const dataUri = fresh ?? retainedDataUri(manager, sessionId)
  if (!dataUri) {
    throw new Error(
      'The preview did not produce a frame in time and there is no recent frame to fall back on. ' +
        'The page may still be loading or busy: wait a moment and retry, or read it with ' +
        'kleron_preview_snapshot instead.'
    )
  }
  return { base64: stripDataUri(dataUri), scope: 'viewport', fallback: fresh == null }
}

async function selectorClip(
  send: <T>(m: string, p?: object) => Promise<T>,
  selector: string
): Promise<Rect> {
  await send('DOM.enable').catch(() => undefined) // already enabled; getDocument below reports real failures
  const { root } = await send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 })
  const { nodeId } = await send<{ nodeId: number }>('DOM.querySelector', {
    nodeId: root.nodeId,
    selector
  })
  if (!nodeId) {
    throw new Error(
      `No element matches selector ${JSON.stringify(selector)} on the current page. ` +
        'Check the selector, or screenshot without one to capture the whole viewport.'
    )
  }
  const box = await send<{ model?: { content: number[] } }>('DOM.getBoxModel', { nodeId })
  const rect = quadToRect(box.model?.content ?? [])
  if (rect.width <= 0 || rect.height <= 0) {
    throw new Error(
      `Element ${JSON.stringify(selector)} has zero size (it may be hidden or display:none) — ` +
        'there is nothing to screenshot.'
    )
  }
  return rect
}

async function fullPageClip(send: <T>(m: string, p?: object) => Promise<T>): Promise<Rect> {
  const metrics = await send<{ cssContentSize?: { width: number; height: number } }>(
    'Page.getLayoutMetrics'
  )
  const width = Math.round(metrics.cssContentSize?.width ?? 0)
  const height = Math.min(Math.round(metrics.cssContentSize?.height ?? 0), MAX_CAPTURE_HEIGHT)
  if (width <= 0 || height <= 0) throw new Error('Could not measure the page size.')
  return { x: 0, y: 0, width, height }
}

async function captureScreenshot(
  send: <T>(m: string, p?: object) => Promise<T>,
  clip: Rect | undefined,
  beyondViewport: boolean
): Promise<string> {
  const shot = await send<{ data?: string }>('Page.captureScreenshot', {
    format: 'png',
    ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
    captureBeyondViewport: beyondViewport
  })
  if (!shot?.data) throw new Error('Chromium returned an empty screenshot.')
  return shot.data
}

function retainedDataUri(
  manager: ReturnType<typeof getPreviewSessionManager>,
  sessionId: string
): string | null {
  return manager.getRetainedScreenshot(sessionId)
}

function retainedFrame(
  manager: ReturnType<typeof getPreviewSessionManager>,
  sessionId: string
): string | null {
  const dataUri = retainedDataUri(manager, sessionId)
  return dataUri ? stripDataUri(dataUri) : null
}

/** Strip the `data:<mime>;base64,` prefix, leaving raw base64 (png or jpeg). */
function stripDataUri(dataUri: string): string {
  const comma = dataUri.indexOf(',')
  return comma >= 0 ? dataUri.slice(comma + 1) : dataUri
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
