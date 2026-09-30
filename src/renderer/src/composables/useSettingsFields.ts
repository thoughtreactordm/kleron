import { SETTINGS_METADATA, type SettingsSchema } from '@shared/settings'

const LABELS = new Map<string, string>(SETTINGS_METADATA.map((m) => [m.key as string, m.label]))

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
  const label = (key: keyof SettingsSchema): string => LABELS.get(key as string) ?? (key as string)
  return { vis, anyVis, label }
}
