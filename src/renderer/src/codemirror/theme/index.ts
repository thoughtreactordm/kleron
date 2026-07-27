/**
 * Native theme engine — chrome derived from the app palette, syntax from the
 * curated palettes in `roles.ts`.
 *
 * `buildEditorTheme` is the one call that turns appearance settings into the
 * extension held by every view's theme compartment.
 */

import type { Extension } from '@codemirror/state'
import { buildChromeTheme } from './chrome'
import { buildHighlightExtension } from './highlight'
import type { ThemeVariant } from './roles'

export interface EditorThemeOptions {
  paletteId: string
  variant: ThemeVariant
  neutral: string
  primary: string
}

/** Chrome + syntax for one appearance state. */
export function buildEditorTheme(options: EditorThemeOptions): Extension {
  return [
    buildChromeTheme({
      neutral: options.neutral,
      primary: options.primary,
      variant: options.variant
    }),
    buildHighlightExtension(options.paletteId, options.variant)
  ]
}

export { buildChromeTheme, isLightColorMode, resolveVariant, type ChromeOptions } from './chrome'
export { buildHighlightExtension, highlightStyleFor } from './highlight'
export {
  currentEditorTheme,
  registerEditorView,
  registeredViewCount,
  setEditorTheme,
  unregisterEditorView
} from './registry'
export {
  DEFAULT_PALETTE_ID,
  PALETTES,
  PALETTE_ITEMS,
  getPalette,
  resolveRoleColors,
  SYNTAX_ROLES,
  type PaletteDefinition,
  type SyntaxRole,
  type ThemeVariant
} from './roles'
export { buildShikiTheme, shikiThemeName, type TextMateTheme } from './shikiTheme'
