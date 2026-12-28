import { computed, type WritableComputedRef } from 'vue'
import {
  SETTINGS_METADATA,
  resolveSettingControl,
  type SettingControlOption,
  type SettingMetadata,
  type SettingUiControl,
  type SettingsSchema
} from '@shared/settings'
// A cycle (the store reads settingLabel), but both sides only touch the other inside functions.
import { useSettingsStore, type SetOptions } from '@renderer/stores/settings'

const LABELS = new Map<string, string>(SETTINGS_METADATA.map((m) => [m.key as string, m.label]))
const DESCRIPTIONS = new Map<string, string>(
  SETTINGS_METADATA.map((m) => [m.key as string, m.description])
)

export function settingLabel(key: keyof SettingsSchema): string {
  return LABELS.get(key as string) ?? (key as string)
}

/** A setting's description from SETTINGS_METADATA, the one copy search, the agent tool and the tab share. */
export function settingDescription(key: keyof SettingsSchema): string {
  return DESCRIPTIONS.get(key as string) ?? ''
}

const META = new Map<string, SettingMetadata>(SETTINGS_METADATA.map((m) => [m.key as string, m]))

export function settingMeta(key: keyof SettingsSchema): SettingMetadata | undefined {
  return META.get(key as string)
}

export function settingControl(
  key: keyof SettingsSchema,
  items?: readonly SettingControlOption[]
): SettingUiControl {
  return resolveSettingControl(META.get(key as string), items)
}

/** A number setting's clamp from SETTINGS_METADATA, to bind on its UInputNumber. */
export function settingBounds(key: keyof SettingsSchema): {
  min?: number
  max?: number
  step?: number
} {
  const m = META.get(key as string)
  return { min: m?.min, max: m?.max, step: m?.step }
}

/**
 * What a number setting should store for an input's value: clamped to its metadata
 * bounds, and its default when the input was cleared (instead of dropping the edit).
 */
export function settingNumberValue(
  key: keyof SettingsSchema,
  value: number | null | undefined
): number {
  const m = META.get(key as string)
  if (typeof value !== 'number' || Number.isNaN(value)) return m?.default as number
  const lo = m?.min ?? -Infinity
  const hi = m?.max ?? Infinity
  return Math.min(hi, Math.max(lo, value))
}

/**
 * A setting as a v-model: reads the resolved value (overrides and mode defaults included) and
 * writes through the store, which reports a failed write itself. Call it in setup. Controls that
 * transform the value or act after a save keep a hand-written computed.
 */
export function settingModel<K extends keyof SettingsSchema>(
  key: K,
  options?: SetOptions
): WritableComputedRef<SettingsSchema[K]> {
  const store = useSettingsStore()
  return computed({
    get: () => store.get(key),
    set: (value) => void store.set(key, value, options)
  })
}

export function formatSettingValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  return String(value)
}

/**
 * Helpers for a Settings tab: `vis` hides rows that don't match the active search, `anyVis` hides
 * a sub-group heading once none of its rows match, and `label` / `desc` read SETTINGS_METADATA so
 * the control and search show the same text.
 */
export function useSettingsFields(props: { filter?: Set<string> | null }): {
  vis: (id: string) => boolean
  anyVis: (...ids: string[]) => boolean
  label: (key: keyof SettingsSchema) => string
  desc: (key: keyof SettingsSchema) => string
} {
  const vis = (id: string): boolean => !props.filter || props.filter.has(id)
  const anyVis = (...ids: string[]): boolean => ids.some(vis)
  return { vis, anyVis, label: settingLabel, desc: settingDescription }
}
