/**
 * Schema-aware editing for settings.json.
 *
 * The previous engine's JSON worker used to supply completion, hover and
 * validation for settings.json through its diagnostics options and a `fileMatch`
 * glob. CodeMirror has no equivalent language service, so `codemirror-json-schema`
 * takes over, driven by the same generated draft-07 schema.
 *
 * It is wired in **JSON5** rather than strict JSON. That worker ran with
 * `allowComments: true` and `SettingsService` strips `//` and block comments
 * before parsing, so a commented settings.json is legal — but the
 * `@codemirror/lang-json` grammar has no comments and reports every one as a
 * syntax error. JSON5 is a superset that accepts them while still catching real
 * syntax errors, so the file keeps its comments and its squiggles mean
 * something.
 *
 * Because the language compartment has already loaded the plain-JSON grammar
 * for a `.json` path, the bundle is raised to `Prec.highest` so its JSON5
 * grammar wins the `language` facet.
 */

import { Prec, type Extension } from '@codemirror/state'
import { getSettingsFilePath, setSettingsFilePath } from '@renderer/stores/settings'
import { buildSettingsJsonSchema } from '@shared/settings'
import { json5Schema } from 'codemirror-json-schema/json5'
import type { JSONSchema7 } from 'json-schema'

/**
 * Resolve the settings.json path up front, rather than waiting for the settings
 * panel to open the file. Opening settings.json from the file explorer has to
 * light up the schema too, and that path never touches the settings panel.
 */
export async function initSettingsJsonSchema(): Promise<void> {
  try {
    setSettingsFilePath(await window.api.settingsGetFilePath())
  } catch (error) {
    console.warn('[settings-json] could not resolve settings.json path', error)
  }
}

/** Whether this path is the app's own settings.json. */
export function isSettingsFile(path: string | undefined): boolean {
  const settingsPath = getSettingsFilePath()
  return !!path && !!settingsPath && path === settingsPath
}

/**
 * Completion, hover and schema validation for settings.json — an empty
 * extension for every other file.
 */
export function settingsJsonExtensions(path: string | undefined): Extension {
  if (!isSettingsFile(path)) return []

  return Prec.highest(json5Schema(buildSettingsJsonSchema() as unknown as JSONSchema7))
}
