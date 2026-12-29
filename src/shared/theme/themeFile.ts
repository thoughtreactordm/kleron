/**
 * Portable named theme file schema (`*.kleron-theme.json`) and pure validator.
 *
 * Kept `@shared/theme`-only (no DOM, no Node `fs`, and no imports from
 * `../settings/`) so main, renderer, and plain Node tests share the exact same
 * validation rules without circular dependencies.
 */

import { isSafeValue, readRampSpec } from './overrides'
import { RAMP_STEPS, resolveRamp, type RampSpec } from './ramp'
import type { ThemeOverrides } from './resolve'
import { DARK_SURFACES, DEFAULT_THEME_ID, findTheme, type DarkSurface } from './themes'
import { findToken } from './tokens'

export const THEME_SCHEMA_VERSION = 1 as const
export const THEME_FILE_EXTENSION = '.kleron-theme.json'
export const MAX_THEME_CSS_BYTES = 128 * 1024
export const MAX_THEME_FILE_BYTES = 512 * 1024
export const MAX_THEME_TOKENS = 500
export const MAX_THEME_NAME_LENGTH = 80
export const MAX_THEME_AUTHOR_LENGTH = 120
export const MAX_THEME_DESCRIPTION_LENGTH = 400
export const THEME_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/

const MAX_BASE_THEME_LENGTH = 64
const MAX_TOKEN_KEY_LENGTH = 128
const MAX_SLUG_BASE_LENGTH = 56
const FORBIDDEN_TOKEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const VALID_COLOR_MODES = new Set<ThemeColorMode>(['light', 'dark', 'system'])
const VALID_DARK_SURFACES = new Set<string>(DARK_SURFACES)

export type ThemeColorMode = 'light' | 'dark' | 'system'

export interface ThemePolishFlags {
  depth: boolean
  sheen: boolean
  glass: boolean
  glassCanvas?: boolean
  glassCanvasOpacity?: number
}

export interface KleronThemeFile {
  schemaVersion: 1
  id: string
  name: string
  author?: string
  description?: string
  createdAt: string
  updatedAt: string
  /** Built-in theme base (e.g. 'kleron', 'nocturne', etc.) */
  baseTheme: string
  /** Optional preferred mode/surface when activating this theme */
  colorMode?: ThemeColorMode
  darkSurface?: DarkSurface
  /** Semantic token overrides (same map shape as theme.overrides) */
  tokens: Record<string, string | RampSpec>
  /** Optional UI Polish layer defaults bundled with the theme */
  polish?: ThemePolishFlags
  /** Optional custom CSS override snippet (capped at 128 KB) */
  customCss?: string
}

export type ThemeValidationErrorCode =
  | 'invalid-json'
  | 'invalid-shape'
  | 'unsupported-version'
  | 'invalid-field'
  | 'invalid-tokens'
  | 'css-too-large'
  | 'file-too-large'

export type ThemeFileValidationResult =
  | { ok: true; theme: KleronThemeFile; orphanTokens: string[]; warnings: string[] }
  | { ok: false; code: ThemeValidationErrorCode; error: string; bytes?: number }

export interface ThemeSaveRequest {
  theme: KleronThemeFile
}

export interface ThemeSaveResult {
  ok: true
  theme: KleronThemeFile
  orphanTokens: string[]
  warnings: string[]
}

export interface ThemeDeleteRequest {
  id: string
}

export interface ThemeDeleteResult {
  ok: true
}

export type ThemeImportResult =
  | {
      ok: true
      theme: KleronThemeFile
      orphanTokens: string[]
      warnings: string[]
      renamedId?: boolean
    }
  | { cancelled: true }
  | { ok: false; code: ThemeValidationErrorCode | 'read-failed'; error: string }

export interface ThemeExportRequest {
  id?: string
  theme?: KleronThemeFile
}

export type ThemeExportResult = { ok: true; path: string } | { cancelled: true }

export interface ThemeOpenCssRequest {
  id?: string
}

export interface ThemeOpenCssResult {
  path: string
}

export interface ThemeCssUpdatedEvent {
  id: string | null
  path: string
  css: string | null
  error?: string
}

export interface ThemeLiveSnapshot {
  baseTheme: string
  colorMode: ThemeColorMode
  darkSurface: DarkSurface
  tokens: ThemeOverrides
  polish?: ThemePolishFlags
  customCss?: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

export function isValidThemeId(id: string): boolean {
  return THEME_ID_REGEX.test(id)
}

export function slugifyThemeId(name: string, existingIds?: ReadonlySet<string>): string {
  let base = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, MAX_SLUG_BASE_LENGTH)
    .replace(/[-_]+$/, '')

  if (!base) base = 'custom-theme'
  if (!existingIds || !existingIds.has(base)) return base

  let suffix = 2
  while (existingIds.has(`${base}-${suffix}`)) {
    suffix += 1
  }
  return `${base}-${suffix}`
}

export function validateThemeOverrides(
  raw: unknown
):
  | { ok: true; overrides: Record<string, string | RampSpec>; orphanTokens: string[] }
  | { ok: false; code: 'invalid-tokens'; error: string } {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: 'invalid-tokens',
      error: 'Theme tokens must be a plain object.'
    }
  }

  const tokenEntries = Object.entries(raw)
  if (tokenEntries.length > MAX_THEME_TOKENS) {
    return {
      ok: false,
      code: 'invalid-tokens',
      error: `Theme defines ${tokenEntries.length} tokens, exceeding the limit of ${MAX_THEME_TOKENS}.`
    }
  }

  const normalizedTokens: Record<string, string | RampSpec> = {}
  const orphanTokens: string[] = []

  for (const [key, value] of tokenEntries) {
    if (key.length === 0 || key.length > MAX_TOKEN_KEY_LENGTH || FORBIDDEN_TOKEN_KEYS.has(key)) {
      return {
        ok: false,
        code: 'invalid-tokens',
        error: `Theme contains an invalid token key "${key}".`
      }
    }

    const descriptor = findToken(key)
    if (descriptor) {
      if (descriptor.kind === 'ramp') {
        if (!isPlainObject(value)) {
          return {
            ok: false,
            code: 'invalid-tokens',
            error: `Token "${key}" must be a valid color ramp object.`
          }
        }
        const spec = readRampSpec(value)
        if (!spec || resolveRamp(spec) === null) {
          return {
            ok: false,
            code: 'invalid-tokens',
            error: `Token "${key}" contains an invalid color ramp specification.`
          }
        }
        normalizedTokens[key] = spec
      } else {
        if (typeof value !== 'string' || !isSafeValue(value)) {
          return {
            ok: false,
            code: 'invalid-tokens',
            error: `Token "${key}" must be a safe non-empty string value (max 512 chars, no ";", "{", "}", "</", or CSS comments).`
          }
        }
        normalizedTokens[key] = value
      }
      continue
    }

    // Unknown token keys are non-fatal orphans, preserved as long as their value is safe.
    if (typeof value === 'string') {
      if (!isSafeValue(value)) {
        return {
          ok: false,
          code: 'invalid-tokens',
          error: `Unknown token "${key}" contains an unsafe or invalid string value.`
        }
      }
      normalizedTokens[key] = value
      orphanTokens.push(key)
      continue
    }

    if (isPlainObject(value)) {
      const spec = readRampSpec(value)
      if (!spec) {
        return {
          ok: false,
          code: 'invalid-tokens',
          error: `Unknown token "${key}" contains an invalid ramp specification.`
        }
      }
      normalizedTokens[key] = spec
      orphanTokens.push(key)
      continue
    }

    return {
      ok: false,
      code: 'invalid-tokens',
      error: `Unknown token "${key}" must be a safe string or valid ramp specification.`
    }
  }

  orphanTokens.sort((a, b) => a.localeCompare(b))
  return { ok: true, overrides: normalizedTokens, orphanTokens }
}

export function validateThemeCss(
  raw: unknown
):
  | { ok: true; css: string }
  | { ok: false; code: 'invalid-field' | 'css-too-large'; error: string; bytes?: number } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'invalid-field',
      error: 'Theme field "customCss" must be a string.'
    }
  }
  if (raw.includes('\0')) {
    return {
      ok: false,
      code: 'invalid-field',
      error: 'Theme custom CSS contains invalid null bytes.'
    }
  }
  const bytes = utf8ByteLength(raw)
  if (bytes > MAX_THEME_CSS_BYTES) {
    return {
      ok: false,
      code: 'css-too-large',
      bytes,
      error: `Custom CSS is ${formatKb(bytes)}, which exceeds the 128 KB limit. Trim the stylesheet and try again.`
    }
  }
  return { ok: true, css: raw }
}

function validateOptionalText(
  raw: unknown,
  field: string,
  maxLength: number
): { ok: true; value?: string } | { ok: false; code: 'invalid-field'; error: string } {
  if (raw === undefined) return { ok: true }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'invalid-field',
      error: `Theme field "${field}" must be a string.`
    }
  }
  const trimmed = raw.trim()
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      code: 'invalid-field',
      error: `Theme field "${field}" must be at most ${maxLength} characters.`
    }
  }
  return trimmed.length > 0 ? { ok: true, value: trimmed } : { ok: true }
}

function validateTimestamp(
  raw: unknown,
  field: 'createdAt' | 'updatedAt',
  allowMissing: boolean,
  fallback: string
): { ok: true; value: string } | { ok: false; code: 'invalid-field'; error: string } {
  if (raw === undefined) {
    if (allowMissing) return { ok: true, value: fallback }
    return {
      ok: false,
      code: 'invalid-field',
      error: `Theme field "${field}" is required and must be an ISO timestamp.`
    }
  }
  if (typeof raw !== 'string' || raw.trim().length === 0 || !Number.isFinite(Date.parse(raw))) {
    return {
      ok: false,
      code: 'invalid-field',
      error: `Theme field "${field}" must be a valid ISO timestamp.`
    }
  }
  return { ok: true, value: raw }
}

export function validateThemeFile(
  raw: unknown,
  options?: { allowMissingTimestamps?: boolean; now?: string }
): ThemeFileValidationResult {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: 'invalid-shape',
      error: 'Theme file must be a JSON object. Choose a valid .kleron-theme.json file.'
    }
  }

  if (raw.schemaVersion !== THEME_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'unsupported-version',
      error: `Unsupported theme schemaVersion "${String(raw.schemaVersion)}". Expected schemaVersion ${THEME_SCHEMA_VERSION}.`
    }
  }

  if (typeof raw.id !== 'string' || !isValidThemeId(raw.id)) {
    return {
      ok: false,
      code: 'invalid-field',
      error:
        'Theme field "id" must be 1-64 lowercase letters, numbers, hyphens, or underscores, starting with a letter or number.'
    }
  }

  if (typeof raw.name !== 'string') {
    return {
      ok: false,
      code: 'invalid-field',
      error: 'Theme field "name" is required and must be a string.'
    }
  }
  const name = raw.name.trim()
  if (name.length === 0 || name.length > MAX_THEME_NAME_LENGTH) {
    return {
      ok: false,
      code: 'invalid-field',
      error: `Theme field "name" must be between 1 and ${MAX_THEME_NAME_LENGTH} characters.`
    }
  }

  const authorResult = validateOptionalText(raw.author, 'author', MAX_THEME_AUTHOR_LENGTH)
  if (!authorResult.ok) return authorResult

  const descriptionResult = validateOptionalText(
    raw.description,
    'description',
    MAX_THEME_DESCRIPTION_LENGTH
  )
  if (!descriptionResult.ok) return descriptionResult

  const allowMissingTimestamps = options?.allowMissingTimestamps === true
  const now = options?.now ?? new Date().toISOString()

  const createdAtResult = validateTimestamp(raw.createdAt, 'createdAt', allowMissingTimestamps, now)
  if (!createdAtResult.ok) return createdAtResult

  const updatedAtResult = validateTimestamp(raw.updatedAt, 'updatedAt', allowMissingTimestamps, now)
  if (!updatedAtResult.ok) return updatedAtResult

  if (typeof raw.baseTheme !== 'string') {
    return {
      ok: false,
      code: 'invalid-field',
      error: 'Theme field "baseTheme" is required and must be a string.'
    }
  }
  const baseTheme = raw.baseTheme.trim()
  if (baseTheme.length === 0 || baseTheme.length > MAX_BASE_THEME_LENGTH) {
    return {
      ok: false,
      code: 'invalid-field',
      error: `Theme field "baseTheme" must be between 1 and ${MAX_BASE_THEME_LENGTH} characters.`
    }
  }

  const warnings: string[] = []
  if (!findTheme(baseTheme)) {
    warnings.push(`Unknown base theme "${baseTheme}"; falling back to "${DEFAULT_THEME_ID}".`)
  }

  let colorMode: ThemeColorMode | undefined
  if (raw.colorMode !== undefined) {
    if (
      typeof raw.colorMode !== 'string' ||
      !VALID_COLOR_MODES.has(raw.colorMode as ThemeColorMode)
    ) {
      return {
        ok: false,
        code: 'invalid-field',
        error: 'Theme field "colorMode" must be "light", "dark", or "system".'
      }
    }
    colorMode = raw.colorMode as ThemeColorMode
  }

  let darkSurface: DarkSurface | undefined
  if (raw.darkSurface !== undefined) {
    if (typeof raw.darkSurface !== 'string' || !VALID_DARK_SURFACES.has(raw.darkSurface)) {
      return {
        ok: false,
        code: 'invalid-field',
        error: `Theme field "darkSurface" must be one of ${DARK_SURFACES.join(', ')}.`
      }
    }
    darkSurface = raw.darkSurface as DarkSurface
  }

  if (!isPlainObject(raw.tokens)) {
    return {
      ok: false,
      code: 'invalid-tokens',
      error: 'Theme field "tokens" is required and must be an object.'
    }
  }

  const tokensResult = validateThemeOverrides(raw.tokens)
  if (!tokensResult.ok) return tokensResult
  const { overrides: normalizedTokens, orphanTokens } = tokensResult

  let polish: ThemePolishFlags | undefined
  if (raw.polish !== undefined) {
    if (
      !isPlainObject(raw.polish) ||
      typeof raw.polish.depth !== 'boolean' ||
      typeof raw.polish.sheen !== 'boolean' ||
      typeof raw.polish.glass !== 'boolean'
    ) {
      return {
        ok: false,
        code: 'invalid-field',
        error: 'Theme field "polish" must specify boolean depth, sheen, and glass flags.'
      }
    }
    if (raw.polish.glassCanvas !== undefined && typeof raw.polish.glassCanvas !== 'boolean') {
      return {
        ok: false,
        code: 'invalid-field',
        error: 'Theme field "polish.glassCanvas" must be a boolean.'
      }
    }
    if (
      raw.polish.glassCanvasOpacity !== undefined &&
      (typeof raw.polish.glassCanvasOpacity !== 'number' ||
        !Number.isFinite(raw.polish.glassCanvasOpacity) ||
        raw.polish.glassCanvasOpacity < 0 ||
        raw.polish.glassCanvasOpacity > 100)
    ) {
      return {
        ok: false,
        code: 'invalid-field',
        error: 'Theme field "polish.glassCanvasOpacity" must be a number between 0 and 100.'
      }
    }
    polish = {
      depth: raw.polish.depth,
      sheen: raw.polish.sheen,
      glass: raw.polish.glass,
      ...(raw.polish.glassCanvas !== undefined ? { glassCanvas: raw.polish.glassCanvas } : {}),
      ...(raw.polish.glassCanvasOpacity !== undefined
        ? { glassCanvasOpacity: raw.polish.glassCanvasOpacity }
        : {})
    }
  }

  let customCss: string | undefined
  if (raw.customCss !== undefined) {
    const cssResult = validateThemeCss(raw.customCss)
    if (!cssResult.ok) return cssResult
    customCss = cssResult.css
  }

  const theme: KleronThemeFile = {
    schemaVersion: THEME_SCHEMA_VERSION,
    id: raw.id,
    name,
    ...(authorResult.value !== undefined ? { author: authorResult.value } : {}),
    ...(descriptionResult.value !== undefined ? { description: descriptionResult.value } : {}),
    createdAt: createdAtResult.value,
    updatedAt: updatedAtResult.value,
    baseTheme,
    ...(colorMode !== undefined ? { colorMode } : {}),
    ...(darkSurface !== undefined ? { darkSurface } : {}),
    tokens: normalizedTokens,
    ...(polish !== undefined ? { polish } : {}),
    ...(customCss !== undefined ? { customCss } : {})
  }

  return { ok: true, theme, orphanTokens, warnings }
}

function tokenValuesEqual(a: string | RampSpec, b: string | RampSpec): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b
  if (a.mode !== b.mode) return false
  if (a.mode === 'palette' && b.mode === 'palette') return a.palette === b.palette
  if (a.mode === 'seed' && b.mode === 'seed') return a.seed === b.seed
  if (a.mode === 'custom' && b.mode === 'custom') {
    return RAMP_STEPS.every((step) => a.steps[step] === b.steps[step])
  }
  return false
}

export function isThemeDirty(theme: KleronThemeFile, live: ThemeLiveSnapshot): boolean {
  const effectiveBase = findTheme(theme.baseTheme) ? theme.baseTheme : DEFAULT_THEME_ID
  if (effectiveBase !== live.baseTheme) return true
  if (theme.colorMode !== undefined && theme.colorMode !== live.colorMode) return true
  if (theme.darkSurface !== undefined && theme.darkSurface !== live.darkSurface) return true
  if (theme.polish !== undefined && live.polish !== undefined) {
    // A saved theme leaves the glass canvas fields out at their defaults.
    const { glassCanvas = true, glassCanvasOpacity = 70 } = theme.polish
    if (
      theme.polish.depth !== live.polish.depth ||
      theme.polish.sheen !== live.polish.sheen ||
      theme.polish.glass !== live.polish.glass ||
      (live.polish.glassCanvas !== undefined && glassCanvas !== live.polish.glassCanvas) ||
      (live.polish.glassCanvasOpacity !== undefined &&
        glassCanvasOpacity !== live.polish.glassCanvasOpacity)
    ) {
      return true
    }
  }

  if (live.customCss !== undefined && (theme.customCss ?? '') !== live.customCss) {
    return true
  }

  const themeKeys = Object.keys(theme.tokens)
  const liveKeys = Object.keys(live.tokens)
  if (themeKeys.length !== liveKeys.length) return true

  for (const key of themeKeys) {
    if (!Object.hasOwn(live.tokens, key)) return true
    if (!tokenValuesEqual(theme.tokens[key], live.tokens[key])) return true
  }

  return false
}
