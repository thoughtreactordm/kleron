import { SETTINGS_METADATA, type SettingsSchema } from '@shared/settings'

const LABELS = new Map<string, string>(SETTINGS_METADATA.map((m) => [m.key as string, m.label]))

/** A setting's label from SETTINGS_METADATA, falling back to its key. */
export function settingLabel(key: keyof SettingsSchema): string {
  return LABELS.get(key as string) ?? (key as string)
}

/** A setting value as short display text: On/Off for booleans, else as-is. */
export function formatSettingValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  return String(value)
}

/**
 * Shared helpers for a Settings tab. `vis` hides rows that don't match the
 * active search, `anyVis` hides a sub-group heading once none of its rows
 * match, and `label` reads a setting's label from SETTINGS_METADATA so the
 * control and settings search always show the same name.
 */
export function useSettingsFields(props: { filter?: Set<string> | null }): {
  vis: (id: string) => boolean
  anyVis: (...ids: string[]) => boolean
  label: (key: keyof SettingsSchema) => string
} {
  const vis = (id: string): boolean => !props.filter || props.filter.has(id)
  const anyVis = (...ids: string[]): boolean => ids.some(vis)
  return { vis, anyVis, label: settingLabel }
}
