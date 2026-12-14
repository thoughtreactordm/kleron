// =============================================================================
// Image downscale / re-encode for attached images (WS10-3).
//
// Pasted/dragged images are persisted as base64 inline on the user message, so
// keeping them small matters for chat.db size and load time. We cap the longest
// edge at MAX_IMAGE_EDGE (Claude vision downsamples to roughly this anyway, so
// larger is wasted bytes) and re-encode to WebP. Animated GIFs are passed
// through untouched — canvas re-encoding would flatten them to a single frame.
// =============================================================================

import type { ContextCard } from '@shared/contextCards'
import type { ChatMessagePart } from '../types/chat'

const MAX_IMAGE_EDGE = 1568
const REENCODE_QUALITY = 0.8

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image decode failed'))
    img.src = src
  })
}

/**
 * Draw an image data URL onto a canvas capped at {@link MAX_IMAGE_EDGE} and
 * encode it as WebP, or PNG where the browser can't produce WebP. Used directly
 * for SVG, which model providers don't take, so the original is never returned.
 * Null when the image doesn't decode or has no intrinsic size.
 */
export async function rasterizeImageDataUrl(dataUrl: string): Promise<string | null> {
  try {
    const img = await loadImage(dataUrl)
    const { naturalWidth: width, naturalHeight: height } = img
    if (!width || !height) return null
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height))
    const targetW = Math.max(1, Math.round(width * scale))
    const targetH = Math.max(1, Math.round(height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, targetW, targetH)
    return canvas.toDataURL('image/webp', REENCODE_QUALITY)
  } catch {
    // An undecodable image: callers decide whether the original is still usable.
    return null
  }
}

/**
 * Downscale + re-encode a raster image data URL. Caps the longest edge at
 * {@link MAX_IMAGE_EDGE} and re-encodes to WebP at {@link REENCODE_QUALITY}.
 * GIFs (possibly animated) are returned unchanged. Falls back to the original
 * data URL on any failure or when re-encoding would not shrink the payload.
 */
export async function downscaleImageDataUrl(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith('data:image/')) return dataUrl
  if (dataUrl.startsWith('data:image/gif')) return dataUrl
  const out = await rasterizeImageDataUrl(dataUrl)
  // Reject a re-encode that didn't actually help (tiny images) or that the
  // browser couldn't produce as WebP (falls back to a PNG data URL).
  if (!out?.startsWith('data:image/webp')) return dataUrl
  return out.length < dataUrl.length ? out : dataUrl
}

/** Extract the media type (e.g. "image/webp") from an image data URI, or null. */
export function dataUriMediaType(dataUri: string): string | null {
  const match = dataUri.match(/^data:(image\/[\w.+-]+);base64,/)
  return match ? match[1] : null
}

/**
 * Convert a pinned image context card into an `image` message part for the
 * transcript + persistence. Returns null when the card carries no usable image
 * data URI.
 */
export function imageCardToPart(
  card: ContextCard
): Extract<ChatMessagePart, { type: 'image' }> | null {
  if (typeof card.content !== 'string') return null
  const mediaType = dataUriMediaType(card.content)
  if (!mediaType) return null
  return {
    type: 'image',
    dataUri: card.content,
    filename: card.title,
    mediaType
  }
}
