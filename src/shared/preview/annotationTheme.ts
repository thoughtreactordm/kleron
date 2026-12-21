// =============================================================================
// Browser Annotation Overlay Theme Builder (WS66-4)
// =============================================================================
// Projects Kleron's resolved theme tokens into literal hex/RGB values for the
// isolated Browser WebContentsView Shadow DOM overlay, Chrome inspect overlay
// `highlightConfig`, and temporary `::selection` stylesheet — with zero
// hardcoded palette colours (passes `audit:colours`).
// =============================================================================

import { contrastRatio, parseColor, themeHex, type SelectedTheme } from '../theme'
import type { AnnotationOverlayTheme, AnnotationRgb } from './annotations'

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 128
  return Math.min(255, Math.max(0, Math.round(n)))
}

export function parseHexRgb(hex: string): AnnotationRgb {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex
  if (clean.length < 6) {
    return { r: 128, g: 128, b: 128 }
  }
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return { r: clampByte(r), g: clampByte(g), b: clampByte(b) }
}

export function pickBestForeground(bgHex: string, candidates: readonly string[]): string {
  const bg = parseColor(bgHex)
  if (!bg || candidates.length === 0) return candidates[0] ?? bgHex
  let best = candidates[0]
  let bestRatio = -1
  for (const candidate of candidates) {
    const fg = parseColor(candidate)
    if (!fg) continue
    const ratio = contrastRatio(fg, bg)
    if (ratio > bestRatio) {
      bestRatio = ratio
      best = candidate
    }
  }
  return best
}

export function buildAnnotationOverlayTheme(theme: SelectedTheme): AnnotationOverlayTheme {
  const hex = themeHex(theme.resolved.tokens)
  const isDark = theme.mode === 'dark'

  const primaryHex = hex.token('accent.primary')
  const primaryStrongHex = hex.step('primary', isDark ? 300 : 600)
  const textHex = hex.token('accent.warning')
  const textStrongHex = hex.step('warning', isDark ? 300 : 600)
  const errorHex = hex.token('accent.error')
  const surfaceHex = hex.token('surface.base')
  const surfaceElevatedHex = hex.token('surface.elevated')
  const borderHex = hex.token('border.accented')
  const textBaseHex = hex.token('text.base')
  const textMutedHex = hex.token('text.muted')
  const invertedHex = hex.token('text.inverted')

  const foregroundCandidates = [invertedHex, textBaseHex, surfaceHex]

  return {
    mode: theme.mode,
    primaryHex,
    primaryStrongHex,
    primaryRgb: parseHexRgb(primaryHex),
    textHex,
    textStrongHex,
    textRgb: parseHexRgb(textHex),
    surfaceHex,
    surfaceElevatedHex,
    borderHex,
    textBaseHex,
    textMutedHex,
    onPrimaryHex: pickBestForeground(primaryHex, foregroundCandidates),
    onTextHex: pickBestForeground(textHex, foregroundCandidates),
    errorHex,
    onErrorHex: pickBestForeground(errorHex, foregroundCandidates),
    fontSans:
      theme.resolved.tokens.get('type.body.family') ??
      'ui-sans-serif, system-ui, -apple-system, sans-serif',
    fontMono:
      theme.resolved.tokens.get('type.mono.family') ??
      'ui-monospace, SFMono-Regular, Menlo, monospace',
    radius: theme.resolved.tokens.get('shape.radius') ?? '6px'
  }
}
