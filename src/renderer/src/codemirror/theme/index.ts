/**
 * Native theme engine — chrome derived from the resolved theme tokens, syntax
 * from the curated palettes in `roles.ts`.
 *
 * `buildEditorTheme` is the one call that turns the resolved theme into the
 * extension held by every view's theme compartment.
 */

export { buildChromeTheme, type ChromeOptions } from './chrome'
export {
  isLightColorMode,
  resolveVariant,
  selectEditorTheme,
  type EditorThemeOptions
} from './selection'
export { buildHighlightExtension, highlightStyleFor } from './highlight'
export {
  buildEditorTheme,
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
