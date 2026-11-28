/**
 * The theme token layer, ported from Oscine. See the wiki page
 * `spec-theme-token-layer` for the decision log.
 *
 * Everything here is pure and `@shared`-only so it tests under plain Node and
 * the main process can resolve the window background from the same code.
 * Application — writing the custom properties, the `.dark` class, feeding
 * CodeMirror and xterm — lives in the renderer.
 */

export {
  clampToGamut,
  formatOklch,
  isOutOfGamut,
  oklch,
  parseColor,
  relativeLuminance,
  toHex,
  type Oklch
} from './color'

export {
  AA_LARGE,
  AA_NON_TEXT,
  AA_NORMAL,
  CONTRAST_PAIRS,
  STRICT_CONTRAST_PAIRS,
  contrastRatio,
  findContrastFailures,
  type ContrastDemand,
  type ContrastFinding,
  type ContrastPair
} from './contrast'

export { cssToHex, hexToRgba, paletteHex, themeHex, withAlpha, type ThemeHex } from './hex'

export { hasOverrides, parseOverrides, withOverride, withoutOverride } from './overrides'

export { TAILWIND_PALETTES, TAILWIND_PALETTE_NAMES } from './palettes'

export {
  RAMP_STEPS,
  SEED_STEP,
  describeRamp,
  isTailwindPalette,
  rampFromSeed,
  resolveRamp,
  type RampSpec,
  type RampStep,
  type RampSteps
} from './ramp'

export {
  resolveTheme,
  type ResolveOptions,
  type ResolvedTheme,
  type ThemeOverrides
} from './resolve'

export {
  PANEL_GAP_MAX_PX,
  isSpaced,
  lengthPx,
  normalizeLength,
  panelGapPx,
  panelRadiusPx
} from './spacing'

export {
  selectTheme,
  windowChrome,
  type SelectedTheme,
  type ThemeSelection,
  type WindowChrome
} from './select'

export {
  BUILT_IN_THEMES,
  DARK_SURFACES,
  DARK_SURFACE_MAPPING,
  DEFAULT_THEME_ID,
  HIGH_CONTRAST_THEME_ID,
  SEMANTIC_MAPPING,
  STRUCTURAL_DEFAULTS,
  findTheme,
  type BuiltInTheme,
  type DarkSurface,
  type SemanticSource,
  type ThemeMode,
  type ThemeVariant
} from './themes'

export {
  COLOR_ROLES,
  FONT_ROLES,
  FONT_STACKS,
  FONT_STYLES,
  FONT_WEIGHTS,
  PUBLIC_TOKENS,
  TOKENS,
  TOKEN_GROUPS,
  findToken,
  rampTokenId,
  type ColorRoleId,
  type FontRoleId,
  type ResolvedTokens,
  type ThemeTokenValues,
  type TokenDescriptor,
  type TokenGroupId,
  type TokenKind
} from './tokens'
