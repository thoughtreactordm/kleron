/**
 * Native theme engine — chrome derived from the resolved theme tokens, syntax
 * from the curated palettes in `roles.ts`.
 *
 * `buildEditorTheme` is the one call that turns the resolved theme into the
 * extension held by every view's theme compartment.
 */

import type { Extension } from '@codemirror/state'
import type { ResolvedTokens } from '@shared/theme'
import { buildChromeTheme } from './chrome'
import { buildHighlightExtension } from './highlight'
import type { ThemeVariant } from './roles'

export interface EditorThemeOptions {
  paletteId: string
  variant: ThemeVariant
  tokens: ResolvedTokens
}

/** Chrome + syntax for one appearance state. */
export function buildEditorTheme(options: EditorThemeOptions): Extension {
  return [
    buildChromeTheme({ tokens: options.tokens, variant: options.variant }),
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
