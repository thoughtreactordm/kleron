// =============================================================================
// artifactScreenshot — hand the agent a picture of what it built (WS14-9).
// =============================================================================
// This is the payoff for mounting artifacts in a real `WebContentsView` instead
// of a sandboxed iframe: the page is driven by a CDP debugger the main process
// owns, so an agent can look at its own output and ship a corrected version
// without a human describing the defect to it.
//
// Two deliberate choices:
//
//   1. The viewport is *overridden* to a fixed desktop size for the duration of
//      the capture rather than inheriting the panel's on-screen bounds. An agent
//      reviewing its layout should see a deterministic 1280px-wide page, not
//      whatever width the user happened to drag the panel to — and the artifact
//      panel may not be open at all when the tool is called.
//
//   2. Every CDP round-trip is raced against a timeout. `Page.captureScreenshot`
//      against a view Chromium has no reason to paint does not fail, it simply
//      never resolves; without the race a single screenshot call would wedge the
//      agent's turn indefinitely.
// =============================================================================

import { app, nativeImage } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ArtifactVersionRef } from '../../../shared/artifacts'
import { getPreviewSessionManager } from '../../preview/PreviewSessionManager'
import { artifactStoreService } from './ArtifactStoreService'
import { artifactViewService } from './ArtifactViewService'

/** Synthetic viewport applied for the capture, then cleared. */
const CAPTURE_WIDTH = 1280
const CAPTURE_HEIGHT = 900
/** Ceiling on a full-page capture — a runaway page must not produce a 40k-tall PNG. */
const MAX_CAPTURE_HEIGHT = 4000
/** Widest image handed back; anything larger is downscaled. */
const MAX_IMAGE_WIDTH = 1280
/** Byte ceiling for the encoded image. Base64 of this still fits a model turn. */
const MAX_IMAGE_BYTES = 1_000_000

const READY_TIMEOUT_MS = 15_000
const CDP_TIMEOUT_MS = 10_000
const READY_POLL_MS = 100
/** Let the compositor produce a frame for the overridden viewport before reading it back. */
const PAINT_SETTLE_MS = 250

export interface ArtifactScreenshotResult {
  version: number
  base64: string
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  bytes: number
  /** Temp-file copy, so a model with no vision (or the user) can still reach it. */
  path: string
  /** True when the capture was scaled down or re-encoded to fit the byte cap. */
  downscaled: boolean
}

/**
 * Mount `artifactId` at `version` if it isn't already, then read a PNG back off
 * its CDP session.
 *
 * Throws with an actionable message on every failure path — the tool layer turns
 * the message into the model's tool result verbatim, so it has to explain what
 * to do next, not just what went wrong.
 */
export async function captureArtifactScreenshot(
  artifactId: string,
  version: ArtifactVersionRef = 'latest'
): Promise<ArtifactScreenshotResult> {
  const meta = artifactStoreService.get(artifactId)
  if (!meta) throw new Error(`Artifact "${artifactId}" does not exist.`)
  if (meta.type !== 'html') {
    throw new Error(
      `Artifact "${artifactId}" is ${meta.type}, and only "html" artifacts render in a web view — ` +
        'there is nothing to screenshot. Read the source back with the artifact panel, or publish ' +
        'an html version if you need a visual check.'
    )
  }

  const resolved = artifactStoreService.resolveVersion(meta, version)
  if (!resolved) {
    const available = meta.versions.map((v) => v.version).join(', ')
    throw new Error(
      `Artifact "${artifactId}" has no version ${String(version)}. Available: ${available || 'none'}.`
    )
  }

  const session = await artifactViewService.open(artifactId, resolved.version)
  const manager = getPreviewSessionManager()
  await waitForReady(session.id)

  await delay(PAINT_SETTLE_MS)

  let data: string
  try {
    await withTimeout(
      manager.sendCommand(session.id, 'Emulation.setDeviceMetricsOverride', {
        width: CAPTURE_WIDTH,
        height: CAPTURE_HEIGHT,
        deviceScaleFactor: 1,
        mobile: false
      }),
      CDP_TIMEOUT_MS,
      'Emulation.setDeviceMetricsOverride'
    )

    const height = await measureContentHeight(session.id)
    const result = await withTimeout(
      manager.sendCommand<{ data?: string }>(session.id, 'Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: CAPTURE_WIDTH, height, scale: 1 }
      }),
      CDP_TIMEOUT_MS,
      'Page.captureScreenshot'
    )
    if (!result?.data) throw new Error('Chromium returned an empty screenshot.')
    data = result.data
  } catch (err) {
    throw new Error(
      `Could not screenshot artifact "${artifactId}": ${(err as Error).message} ` +
        'The artifact view may not be painting. Ask the user to open the Artifact panel for it, then retry.'
    )
  } finally {
    // Best-effort restore: leaving the override on would pin the user's live
    // panel to the capture viewport.
    try {
      await withTimeout(
        manager.sendCommand(session.id, 'Emulation.clearDeviceMetricsOverride'),
        CDP_TIMEOUT_MS,
        'Emulation.clearDeviceMetricsOverride'
      )
    } catch {
      // The view may already be gone; nothing left to restore.
    }
  }

  const encoded = encodeWithinBudget(data)
  const path = await writeTempCopy(artifactId, resolved.version, encoded)

  return { version: resolved.version, ...encoded, path }
}

/** Full document height, clamped. Falls back to the viewport when CDP won't say. */
async function measureContentHeight(sessionId: string): Promise<number> {
  try {
    const metrics = await withTimeout(
      getPreviewSessionManager().sendCommand<{
        cssContentSize?: { height: number }
        contentSize?: { height: number }
      }>(sessionId, 'Page.getLayoutMetrics'),
      CDP_TIMEOUT_MS,
      'Page.getLayoutMetrics'
    )
    const measured = metrics?.cssContentSize?.height ?? metrics?.contentSize?.height ?? 0
    if (!Number.isFinite(measured) || measured <= 0) return CAPTURE_HEIGHT
    return Math.min(Math.max(Math.round(measured), CAPTURE_HEIGHT), MAX_CAPTURE_HEIGHT)
  } catch {
    return CAPTURE_HEIGHT
  }
}

/**
 * Bring the capture under `MAX_IMAGE_BYTES` in escalating steps: downscale to
 * the width cap, then trade PNG for JPEG, then downscale harder. A screenshot
 * that blows a model's turn budget is worse than a slightly soft one.
 */
function encodeWithinBudget(pngBase64: string): {
  base64: string
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  bytes: number
  downscaled: boolean
} {
  let image = nativeImage.createFromBuffer(Buffer.from(pngBase64, 'base64'))
  let downscaled = false

  if (image.isEmpty()) {
    throw new Error('Chromium returned an image Electron could not decode.')
  }

  if (image.getSize().width > MAX_IMAGE_WIDTH) {
    image = image.resize({ width: MAX_IMAGE_WIDTH, quality: 'good' })
    downscaled = true
  }

  let buffer = image.toPNG()
  let mimeType: 'image/png' | 'image/jpeg' = 'image/png'

  if (buffer.length > MAX_IMAGE_BYTES) {
    buffer = image.toJPEG(80)
    mimeType = 'image/jpeg'
    downscaled = true
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    image = image.resize({ width: Math.round(MAX_IMAGE_WIDTH / 2), quality: 'good' })
    buffer = image.toJPEG(70)
    mimeType = 'image/jpeg'
  }

  const { width, height } = image.getSize()
  return {
    base64: buffer.toString('base64'),
    mimeType,
    width,
    height,
    bytes: buffer.length,
    downscaled
  }
}

/**
 * Park a copy in the OS temp dir — deliberately not in `.kleron/artifacts/`,
 * which is git-tracked and would collect a PNG per self-review round.
 */
async function writeTempCopy(
  artifactId: string,
  version: number,
  encoded: { base64: string; mimeType: string }
): Promise<string> {
  const dir = join(app.getPath('temp'), 'kleron-artifact-screenshots')
  await mkdir(dir, { recursive: true })
  const ext = encoded.mimeType === 'image/jpeg' ? 'jpg' : 'png'
  const path = join(dir, `${artifactId}-v${version}-${Date.now()}.${ext}`)
  await writeFile(path, Buffer.from(encoded.base64, 'base64'))
  return path
}

/**
 * Block until the session reports `ready`. `open()` resolves as soon as the
 * session is created or revived, which is before the page has loaded — capturing
 * at that point yields a blank frame.
 */
async function waitForReady(sessionId: string): Promise<void> {
  const manager = getPreviewSessionManager()
  const deadline = Date.now() + READY_TIMEOUT_MS

  for (;;) {
    const session = manager.get(sessionId)
    if (!session) throw new Error('The artifact view was torn down before it could be captured.')
    if (session.status === 'ready') return
    // `stopped` is terminal too, but only reachable if something tore the view
    // down mid-wait — treat it the same as a crash rather than polling to the
    // deadline for a session that will never come back.
    if (session.status === 'crashed' || session.status === 'stopped') {
      throw new Error(`The artifact view is ${session.status}.`)
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `The artifact view did not become ready within ${READY_TIMEOUT_MS / 1000}s (status: ${session.status}).`
      )
    }
    await delay(READY_POLL_MS)
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms.`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer)) as Promise<T>
}
