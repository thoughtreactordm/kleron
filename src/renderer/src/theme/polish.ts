import type { ThemePolishFlags } from '@shared/theme'

/**
 * Polish (spec-themes-2 TH5 / spec-ui-effects): three designed layers over the
 * flat look, each on or off. Values live in `theme/polish.css`; this writes the
 * root flags it keys on (`data-fx-depth|sheen|glass|glass-window="on|off"`) and
 * the live Glass canvas opacity (`--fx-canvas-opacity`).
 */
export const POLISH_KEYS = {
  depth: 'appearance.polish.depth',
  sheen: 'appearance.polish.sheen',
  glass: 'appearance.polish.glass'
} as const

export const POLISH_GLASS_KEYS = {
  canvas: 'appearance.polish.glassCanvas',
  canvasOpacity: 'appearance.polish.glassCanvasOpacity'
} as const

export const DEFAULT_GLASS_CANVAS_OPACITY = 70

export type PolishLayer = keyof typeof POLISH_KEYS
export type PolishFlags = ThemePolishFlags

export const DEFAULT_POLISH_FLAGS: PolishFlags = {
  depth: false,
  sheen: false,
  glass: false,
  glassCanvas: true,
  glassCanvasOpacity: DEFAULT_GLASS_CANVAS_OPACITY
}

export const POLISH_CACHE_KEY = 'kleron-polish-flags'

function clampCanvasOpacity(raw: number | undefined): number {
  const value = raw ?? DEFAULT_GLASS_CANVAS_OPACITY
  if (!Number.isFinite(value)) return DEFAULT_GLASS_CANVAS_OPACITY
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function applyPolish(
  flags: PolishFlags,
  root: HTMLElement = document.documentElement,
  options?: { glassWindow?: boolean }
): void {
  const glassCanvas = flags.glassCanvas ?? true
  const opacity = clampCanvasOpacity(flags.glassCanvasOpacity)

  root.dataset.fxDepth = flags.depth ? 'on' : 'off'
  root.dataset.fxSheen = flags.sheen ? 'on' : 'off'
  root.dataset.fxGlass = flags.glass ? 'on' : 'off'

  const seeThrough =
    options?.glassWindow ??
    Boolean(typeof window !== 'undefined' && window.api?.glassWindowState?.seeThrough)
  root.dataset.fxGlassWindow = flags.glass && glassCanvas && seeThrough ? 'on' : 'off'
  root.style?.setProperty('--fx-canvas-opacity', `${opacity}%`)

  if (
    typeof document !== 'undefined' &&
    root === document.documentElement &&
    typeof localStorage !== 'undefined'
  ) {
    try {
      localStorage.setItem(
        POLISH_CACHE_KEY,
        JSON.stringify({
          depth: flags.depth,
          sheen: flags.sheen,
          glass: flags.glass,
          glassCanvas,
          glassCanvasOpacity: opacity
        })
      )
    } catch {
      // Storage may be unavailable or full; next load falls back to defaults until settings hydrate.
    }
  }
}
