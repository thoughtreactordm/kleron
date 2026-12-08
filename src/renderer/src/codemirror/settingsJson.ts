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

import { linter, type Diagnostic } from '@codemirror/lint'
import { Prec, type Extension } from '@codemirror/state'
import { hoverTooltip, type EditorView } from '@codemirror/view'
import { getSettingsFilePath } from '@renderer/stores/settings'
import { buildSettingsJsonSchema } from '@shared/settings'
import { json5, json5Language, json5ParseLinter } from 'codemirror-json5'
import { handleRefresh, stateExtensions } from 'codemirror-json-schema'
import { json5Completion, json5SchemaHover, json5SchemaLinter } from 'codemirror-json-schema/json5'
import type { JSONSchema7 } from 'json-schema'

/** Whether this path is the app's own settings.json. */
export function isSettingsFile(path: string | undefined): boolean {
  const settingsPath = getSettingsFilePath()
  return !!path && !!settingsPath && path === settingsPath
}

type LintResult = readonly Diagnostic[] | Promise<readonly Diagnostic[]>

/**
 * Wrap a CodeMirror linter so empty / whitespace-only JSON documents produce
 * no diagnostics instead of flagging an "invalid end of input" or type error
 * on a freshly created file.
 */
function skipWhenEmpty<R extends LintResult>(
  lint: (view: EditorView) => R
): (view: EditorView) => R | Diagnostic[] {
  return (view: EditorView): R | Diagnostic[] => {
    if (view.state.doc.toString().trim().length === 0) return []
    return lint(view)
  }
}

/** JSON5 syntax linter that treats empty / whitespace-only files cleanly. */
export function emptySafeJson5ParseLinter(): (view: EditorView) => LintResult {
  return skipWhenEmpty(json5ParseLinter())
}

/** JSON5 schema linter that treats empty / whitespace-only files cleanly. */
export function emptySafeJson5SchemaLinter(): (view: EditorView) => LintResult {
  return skipWhenEmpty(json5SchemaLinter())
}

/**
 * Completion, hover and schema validation for settings.json — an empty
 * extension for every other file.
 */
export function settingsJsonExtensions(path: string | undefined): Extension {
  if (!isSettingsFile(path)) return []

  const schema = buildSettingsJsonSchema() as unknown as JSONSchema7
  return Prec.highest([
    json5(),
    linter(emptySafeJson5ParseLinter()),
    linter(emptySafeJson5SchemaLinter(), { needsRefresh: handleRefresh }),
    json5Language.data.of({ autocomplete: json5Completion() }),
    hoverTooltip(json5SchemaHover()),
    stateExtensions(schema)
  ])
}
