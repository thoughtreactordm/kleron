// Brings a raw PNG under a model-turn budget, shared by the artifact and live-preview screenshot
// tools so both use one transport. Steps: downscale to a width cap, trade PNG for JPEG, then
// downscale and compress harder, then drop a temp-file copy.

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
 * JPEG fallbacks tried in order once PNG is over budget, each resized from the
 * width-capped original (never from a previous, already-softened step).
 */
const JPEG_LADDER: ReadonlyArray<{ width: number; quality: number }> = [
  { width: MAX_IMAGE_WIDTH, quality: 80 },
  { width: Math.round(MAX_IMAGE_WIDTH / 2), quality: 70 },
  { width: Math.round(MAX_IMAGE_WIDTH / 2), quality: 50 },
  { width: Math.round(MAX_IMAGE_WIDTH / 4), quality: 50 }
]

/**
 * Brings pngBase64 under MAX_IMAGE_BYTES in escalating steps: width cap, then JPEG, then harder
 * downscale and compression. Throws if the last step is still over budget, such as a very tall
 * page, rather than return an image a turn cannot carry.
 */
export function encodeScreenshotWithinBudget(pngBase64: string): EncodedScreenshot {
  const decoded = nativeImage.createFromBuffer(Buffer.from(pngBase64, 'base64'))

  if (decoded.isEmpty()) {
    throw new Error('Chromium returned an image Electron could not decode.')
  }

  const capped = decoded.getSize().width > MAX_IMAGE_WIDTH
  const base = capped ? decoded.resize({ width: MAX_IMAGE_WIDTH, quality: 'good' }) : decoded
  let image = base
  let buffer = base.toPNG()
  let mimeType: 'image/png' | 'image/jpeg' = 'image/png'
  let downscaled = capped

  for (const step of JPEG_LADDER) {
    if (buffer.length <= MAX_IMAGE_BYTES) break
    image =
      step.width < base.getSize().width ? base.resize({ width: step.width, quality: 'good' }) : base
    buffer = image.toJPEG(step.quality)
    mimeType = 'image/jpeg'
    downscaled = true
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error(
      `The screenshot is still ${(buffer.length / 1_000_000).toFixed(1)} MB after downscaling to ` +
        `${image.getSize().width}px wide, over the 1 MB limit. Capture a smaller area: ` +
        'pass a selector, or take the viewport instead of the full page.'
    )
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
