// =============================================================================
// screenshotEncoding — bring a raw PNG under a model-turn budget (WS14-9/WS18-3).
// =============================================================================
// Factored out of artifactScreenshot so the preview-readback screenshot tool
// (WS18-3) reuses the *exact* transport the artifact self-review loop already
// proved: downscale to a width cap, trade PNG for JPEG, downscale harder — in
// escalating steps until the encoded image fits a model turn — then drop a
// temp-file copy so a vision-less model (or the user) can still reach it.
//
// This is the "transport, not capture" the WS18-3 card calls out: capturing the
// pixels differs between an artifact WebContentsView and a live dev-server
// preview, but the budget/encode/write path must not be duplicated.
// =============================================================================

import { app, nativeImage } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Widest image handed back; anything larger is downscaled. */
export const MAX_IMAGE_WIDTH = 1280
/** Byte ceiling for the encoded image. Base64 of this still fits a model turn. */
export const MAX_IMAGE_BYTES = 1_000_000

export interface EncodedScreenshot {
  base64: string
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  bytes: number
  /** True when the capture was scaled down or re-encoded to fit the byte cap. */
  downscaled: boolean
}

/**
 * Bring `pngBase64` under `MAX_IMAGE_BYTES` in escalating steps: downscale to
 * the width cap, then trade PNG for JPEG, then downscale harder. A screenshot
 * that blows a model's turn budget is worse than a slightly soft one.
 */
export function encodeScreenshotWithinBudget(pngBase64: string): EncodedScreenshot {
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
 * Park a copy in the OS temp dir — deliberately not under a git-tracked path,
 * which would collect a PNG per capture. `subdir` scopes each caller's shots;
 * `baseName` identifies the source (a timestamp is appended to keep it unique).
 */
export async function writeScreenshotTempCopy(
  subdir: string,
  baseName: string,
  encoded: { base64: string; mimeType: string }
): Promise<string> {
  const dir = join(app.getPath('temp'), subdir)
  await mkdir(dir, { recursive: true })
  const ext = encoded.mimeType === 'image/jpeg' ? 'jpg' : 'png'
  const path = join(dir, `${baseName}-${Date.now()}.${ext}`)
  await writeFile(path, Buffer.from(encoded.base64, 'base64'))
  return path
}
