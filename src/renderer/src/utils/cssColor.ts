/**
 * Named Tailwind palette steps as literal colours.
 *
 * For the deliberately fixed colours that are not theme tokens — the curated
 * syntax palettes, categorical lane colours — in the forms CodeMirror, xterm
 * and Electron take. Theme-driven colours come from `themeHex` over the
 * resolved tokens instead; reaching for a palette name there is how a theme
 * fails to reach the editor.
 *
 * Reads the generated palette data in `@shared/theme`, so there is no canvas
 * and no DOM: the same values run in vitest and in the main process.
 */

import { hexToRgba, paletteHex, withAlpha } from '@shared/theme'

export type Shade = 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950

/** A Tailwind palette step as `#rrggbb`. */
export function twHex(name: string, shade: Shade): string {
  return paletteHex(name, shade)
}

/** Same as twHex but appends an alpha byte → #rrggbbaa. */
export function twHexAlpha(name: string, shade: Shade, alpha: number): string {
  return withAlpha(twHex(name, shade), alpha)
}

/** Same as twHex but returns an rgba() string (for xterm). */
export function twRgba(name: string, shade: Shade, alpha: number): string {
  return hexToRgba(twHex(name, shade), alpha)
}
