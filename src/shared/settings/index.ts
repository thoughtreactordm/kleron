export {
  SETTINGS_DEFAULTS,
  SETTINGS_METADATA,
  type ChatDensityMode,
  type SettingMetadata,
  type SettingValueType,
  type SettingsGroup,
  type SettingsSchema,
  type TailwindColor,
  type TailwindNeutral
} from './schema'

export { ANSI_PALETTES, type AnsiPalette } from './ansiPalettes'

export { buildSettingsJsonSchema, type SettingsJsonSchema } from './jsonSchema'

export { migrateStoredSettings } from './migrate'
