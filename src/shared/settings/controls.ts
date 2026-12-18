// ---------------------------------------------------------------------------
// Declarative Settings control resolution (WS64-3 / Q6)
// ---------------------------------------------------------------------------
// Maps SettingMetadata (+ optional rendered option items) to the Nuxt UI
// control kind and formats numeric slider readouts consistently.
// ---------------------------------------------------------------------------

import type { SettingMetadata, SettingUiControl } from './types'

/** Option item passed to segmented toggle groups or select dropdowns. */
export interface SettingControlOption<T extends string | number = string | number> {
  label: string
  value: T
  icon?: string
  description?: string
  disabled?: boolean
}

/** Minimum enum/option count for auto-selecting a segmented toggle group. */
export const SEGMENTED_MIN_OPTIONS = 2

/** Maximum enum/option count for auto-selecting a segmented toggle group. */
export const SEGMENTED_MAX_OPTIONS = 4

/** Maximum single-option label length (chars) for auto-selecting a segmented toggle group. */
export const SEGMENTED_MAX_LABEL_LENGTH = 16

/** Maximum combined label length across all options for auto-selecting a segmented toggle group. */
export const SEGMENTED_MAX_TOTAL_LABEL_LENGTH = 44

const COMPACT_UNITS = new Set(['px', 'ms', 's', 'h', '%', '×', 'x'])

/**
 * Resolve which UI control renders a setting:
 * 1. Explicit `meta.uiControl` override always wins.
 * 2. Numeric settings with both `min` and `max` auto-select `'slider'`.
 *    Numeric settings with an `enum` (no bounds) auto-select `'select'`.
 *    Other numeric settings fall back to `'input'`.
 * 3. Non-boolean option settings with 2–4 concise labels (and no per-option descriptions)
 *    auto-select `'segmented'`; larger or verbose option sets select `'select'`.
 * 4. Everything else defaults to `'input'`.
 */
export function resolveSettingControl(
  meta: Pick<SettingMetadata, 'valueType' | 'uiControl' | 'min' | 'max' | 'enum'> | undefined,
  items?: readonly SettingControlOption[]
): SettingUiControl {
  if (!meta) {
    if (items && items.length > 0) return isConciseSegmentedOptions(items) ? 'segmented' : 'select'
    return 'input'
  }

  if (meta.uiControl) return meta.uiControl

  if (meta.valueType === 'number') {
    if (meta.min !== undefined && meta.max !== undefined) return 'slider'
    if ((items && items.length > 0) || (meta.enum && meta.enum.length > 0)) return 'select'
    return 'input'
  }

  if (meta.valueType === 'boolean') {
    return 'input'
  }

  if (items && items.length > 0) {
    return isConciseSegmentedOptions(items) ? 'segmented' : 'select'
  }

  if (meta.enum && meta.enum.length > 0) {
    return isConciseSegmentedLabels(meta.enum) ? 'segmented' : 'select'
  }

  return 'input'
}

/** Whether rendered option items fit cleanly in a horizontal segmented toggle group. */
export function isConciseSegmentedOptions(items: readonly SettingControlOption[]): boolean {
  if (items.length < SEGMENTED_MIN_OPTIONS || items.length > SEGMENTED_MAX_OPTIONS) return false
  if (items.some((item) => Boolean(item.description))) return false
  return isConciseSegmentedLabels(items.map((item) => item.label))
}

/** Whether raw label strings are short enough for a horizontal segmented toggle group. */
export function isConciseSegmentedLabels(labels: readonly string[]): boolean {
  if (labels.length < SEGMENTED_MIN_OPTIONS || labels.length > SEGMENTED_MAX_OPTIONS) return false
  let total = 0
  for (const raw of labels) {
    const len = raw.trim().length
    if (len === 0 || len > SEGMENTED_MAX_LABEL_LENGTH) return false
    total += len
  }
  return total <= SEGMENTED_MAX_TOTAL_LABEL_LENGTH
}

/** Count decimal places in a step value (e.g. 0.05 -> 2, 1 -> 0). */
function stepDecimals(step?: number): number {
  if (!step || !Number.isFinite(step) || Number.isInteger(step)) return 0
  const s = step.toString()
  const expIdx = s.indexOf('e-')
  if (expIdx !== -1) return Number.parseInt(s.slice(expIdx + 2), 10)
  const dot = s.indexOf('.')
  return dot === -1 ? 0 : s.length - dot - 1
}

/**
 * Format a numeric setting value for a live slider readout badge, rounding away
 * IEEE-754 float drift and appending `unit` when present.
 */
export function formatSettingNumber(value: number, unit?: string, step?: number): string {
  const decimals = stepDecimals(step)
  const clean = Number.isFinite(value)
    ? decimals > 0
      ? Number(value.toFixed(decimals)).toString()
      : Number(value.toFixed(4)).toString()
    : '0'
  if (!unit) return clean
  return COMPACT_UNITS.has(unit) ? `${clean}${unit}` : `${clean} ${unit}`
}
