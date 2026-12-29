/**
 * The theme token layer. Everything here is pure and `@shared`-only, so it tests under plain Node
 * and the main process can resolve the window background from the same code. Writing custom
 * properties and feeding CodeMirror and xterm lives in the renderer.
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
  AA_NORMAL,
  CONTRAST_PAIRS,
  STRICT_CONTRAST_PAIRS,
  contrastRatio,
  findContrastFailures,
  type ContrastFinding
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

export { resolveTheme, type ResolvedTheme, type ThemeOverrides } from './resolve'

export { isSpaced, lengthPx, panelGapPx, panelRadiusPx } from './spacing'

export { selectTheme, windowChrome, type SelectedTheme, type WindowChrome } from './select'

export {
  BUILT_IN_THEMES,
  DARK_SURFACES,
  DEFAULT_THEME_ID,
  HIGH_CONTRAST_THEME_ID,
  findTheme,
  type DarkSurface,
  type ThemeMode
} from './themes'

export {
  FONT_STACKS,
  FONT_STYLES,
  FONT_WEIGHTS,
  PUBLIC_TOKENS,
  TOKENS,
  TOKEN_GROUPS,
  rampTokenId,
  type ResolvedTokens,
  type TokenDescriptor
} from './tokens'

export {
  MAX_THEME_AUTHOR_LENGTH,
  MAX_THEME_CSS_BYTES,
  MAX_THEME_DESCRIPTION_LENGTH,
  MAX_THEME_FILE_BYTES,
  MAX_THEME_NAME_LENGTH,
  THEME_FILE_EXTENSION,
  THEME_SCHEMA_VERSION,
  isThemeDirty,
  isValidThemeId,
  slugifyThemeId,
  utf8ByteLength,
  validateThemeCss,
  validateThemeFile,
  type KleronThemeFile,
  type ThemeCssUpdatedEvent,
  type ThemeDeleteRequest,
  type ThemeDeleteResult,
  type ThemeExportRequest,
  type ThemeExportResult,
  type ThemeImportResult,
  type ThemeLiveSnapshot,
  type ThemeOpenCssRequest,
  type ThemeOpenCssResult,
  type ThemePolishFlags,
  type ThemeSaveRequest,
  type ThemeSaveResult
} from './themeFile'
