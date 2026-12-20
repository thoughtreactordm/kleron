// ---------------------------------------------------------------------------
// Agent settings access & shared validation helpers (WS64-4 / Q8–Q9)
// ---------------------------------------------------------------------------
// Single source of truth for metadata lookup, agent visibility/writability,
// Settings tab breadcrumbs, and runtime value validation shared between
// SettingsService and the Kleron MCP settings tools.
// ---------------------------------------------------------------------------

import { validateThemeCss, validateThemeOverrides } from '../theme/themeFile'
import { SETTINGS_METADATA } from './metadata'
import { isSecretSettingKey } from './secrets'
import { getSettingsSection } from './sections'
import type { SettingMetadata, SettingsSchema } from './types'

let metaByKey: Map<string, SettingMetadata> | null = null

function getMetaMap(): Map<string, SettingMetadata> {
  if (!metaByKey) {
    metaByKey = new Map(SETTINGS_METADATA.map((meta) => [meta.key, meta]))
  }
  return metaByKey
}

/** Look up metadata for a setting key in O(1), or undefined when unknown. */
export function getSettingMeta(key: string): SettingMetadata | undefined {
  return getMetaMap().get(key)
}

/**
 * Defense-in-depth visibility check: secrets are never visible to agents,
 * even if metadata were misconfigured.
 */
export function isAgentVisibleSetting(meta: SettingMetadata): boolean {
  return meta.agentAccess !== 'hidden' && !meta.secret && !isSecretSettingKey(meta.key)
}

/** True only when an agent may propose a change (still gated by user approval). */
export function isAgentWritableSetting(meta: SettingMetadata): boolean {
  return isAgentVisibleSetting(meta) && meta.agentAccess === 'write-gated'
}

/** Human-readable Settings screen breadcrumb for a setting (e.g. "Settings → Delegation"). */
export function settingsTabBreadcrumb(meta: Pick<SettingMetadata, 'group'>): string {
  const section = getSettingsSection(meta.group)
  return section ? `Settings → ${section.label}` : `Settings → ${meta.group}`
}

/**
 * Validate a candidate value against its `SETTINGS_METADATA` constraints.
 * Returns `null` when valid, or an error string when invalid.
 */
export function validateSettingValue(key: keyof SettingsSchema, value: unknown): string | null {
  const meta = getSettingMeta(key)
  if (!meta) return `${key}: unknown settings key`
  if (value === null && meta.nullable) return null

  if (meta.valueType === 'boolean' && typeof value !== 'boolean') {
    return `${key}: expected boolean`
  }
  if (meta.valueType === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `${key}: expected number`
    }
    if (meta.min !== undefined && value < meta.min) return `${key}: must be >= ${meta.min}`
    if (meta.max !== undefined && value > meta.max) return `${key}: must be <= ${meta.max}`
  }
  if (meta.valueType === 'string') {
    if (typeof value !== 'string') return `${key}: expected string`
    if (meta.enum && !meta.enum.includes(value)) {
      return `${key}: must be one of ${meta.enum.join(', ')}`
    }
    if (key === 'theme.customCss') {
      const cssResult = validateThemeCss(value)
      if (!cssResult.ok) return `${key}: ${cssResult.error}`
    }
  }
  if (meta.valueType === 'string[]') {
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
      return `${key}: expected string[]`
    }
  }
  if (meta.valueType === 'record') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return `${key}: expected object`
    }
    if (key === 'theme.overrides') {
      const overridesResult = validateThemeOverrides(value)
      if (!overridesResult.ok) return `${key}: ${overridesResult.error}`
    }
  }
  return null
}
