/**
 * Literal Tailwind palette steps for fixed colours that aren't theme tokens. Theme-driven colours
 * must use `themeHex` over the resolved tokens, or the theme never reaches the editor. Reads
 * generated palette data, so it needs no DOM.
 */

import { paletteHex } from '@shared/theme'

export type Shade = 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950

/** A Tailwind palette step as `#rrggbb`. */
export function twHex(name: string, shade: Shade): string {
  return paletteHex(name, shade)
}
