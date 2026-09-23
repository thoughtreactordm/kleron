// deterministicFacts.ts — the flags the router can MEASURE rather than ask.
// Jev is weak at arithmetic, so it is never asked size or count questions:
// these facts override whatever it answers for the same flag.

import type { RouteHints } from '../../../../shared/delegate/route'
import { estimateTokens } from '../../decision/state'
import type { PreloadManifest } from './types'

/**
 * Preload + prompt size (tokens) above which a task needs a long-context model.
 * Sized to typical small-local-model windows. Below it, any tier model fits.
 */
export const LONG_CONTEXT_TOKEN_THRESHOLD = 32_000

/** Raster images a delegate can only use with a vision model. */
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|avif)$/i

/** Same chars-per-token heuristic the decision state budget uses. */
const BYTES_PER_TOKEN = 4

export interface DeterministicFacts {
  /** Prompt + preload size in tokens; the long-context bar a model must clear. */
  tokenEstimate: number
  imageCount: number
  needsLongCtx: boolean
  needsVision: boolean
  /** Only a `write` hint can force this; otherwise it is a profile question. */
  forceWrite: boolean
}

export function isImagePath(path: string): boolean {
  return IMAGE_EXT.test(path)
}

export function deriveFacts(
  prompt: string,
  preload: PreloadManifest,
  hints: RouteHints = {}
): DeterministicFacts {
  const preloadBytes =
    preload.files.reduce((sum, f) => sum + f.bytes, 0) +
    preload.wikiDocs.reduce((sum, d) => sum + d.bytes, 0)
  const tokenEstimate = estimateTokens(prompt) + Math.ceil(preloadBytes / BYTES_PER_TOKEN)
  const imageCount = preload.files.filter((f) => isImagePath(f.path)).length
  const needs = new Set(hints.needs ?? [])
  return {
    tokenEstimate,
    imageCount,
    needsLongCtx: needs.has('long-context') || tokenEstimate >= LONG_CONTEXT_TOKEN_THRESHOLD,
    needsVision: needs.has('vision') || imageCount > 0,
    forceWrite: needs.has('write')
  }
}
