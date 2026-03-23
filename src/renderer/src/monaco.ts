/**
 * Monaco Editor loader configuration.
 *
 * Setup notes:
 * - Package: `@guolao/vue-monaco-editor` (Vue 3 port of @monaco-editor/react)
 *   NOTE: The orchestration plan referenced `@monaco-editor/vue` which does not exist
 *   on npm. `@guolao/vue-monaco-editor` is the correct Vue 3 equivalent — it uses
 *   `@monaco-editor/loader` internally and exposes `VueMonacoEditor` and
 *   `VueMonacoDiffEditor` components (not `MonacoEditor`/`MonacoDiffEditor`).
 * - `loader.config({ monaco })` points the AMD loader at local node_modules instead
 *   of the default CDN, satisfying Electron's offline/CSP requirements.
 * - This file must be imported in main.ts AFTER monaco-env.ts (which sets
 *   window.MonacoEnvironment before monaco-editor's pre-bundle captures globalThis).
 *
 * Worker setup (see monaco-env.ts):
 * - The pre-bundled monaco-editor.js captures `globalThis.MonacoEnvironment` at module
 *   parse time. monaco-env.ts must run first so Monaco finds our getWorker definition.
 * - Workers are provided via Vite's `?worker` imports, which produce blob: URLs in
 *   production and avoid CSP violations from Vite dev-server worker URLs.
 *
 * CSP changes (src/renderer/index.html):
 * - Added `worker-src blob:` — Monaco workers are created from blob: URLs.
 * - Added `connect-src 'self' blob:` as a belt-and-suspenders addition for worker comms.
 *
 * Fallback plan:
 * - If `@guolao/vue-monaco-editor` has issues with a future Electron renderer protocol
 *   change, the alternative is `vite-plugin-monaco-editor` with explicit worker config.
 */

import loader from '@monaco-editor/loader'
import * as monaco from 'monaco-editor'
import { json as monacoJson } from 'monaco-editor'
import themeList from '../../../node_modules/monaco-themes/themes/themelist.json'
import { twHex, twHexAlpha } from '@renderer/utils/cssColor'
import { SETTINGS_METADATA } from '@shared/settings'

// Use local node_modules — not CDN
loader.config({ monaco })

// Lazy-load community theme JSON files (relative to this file → project root node_modules)
// In dev mode Vite exposes JSON directly; in production it wraps in { default: ... }
const themeModules = import.meta.glob<
  monaco.editor.IStandaloneThemeData & { default?: monaco.editor.IStandaloneThemeData }
>('../../../node_modules/monaco-themes/themes/*.json')

const definedThemes = new Set<string>(['vs', 'vs-dark', 'hc-black'])

/** Cache of loaded community theme data for reuse. */
const loadedThemeData = new Map<string, monaco.editor.IStandaloneThemeData>()

function defineMatchUITheme(colors: Record<string, string>): void {
  monaco.editor.defineTheme('match-ui', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors
  })
  definedThemes.add('match-ui')
}

/** Pre-define match-ui with stone/amber fallbacks so editors can reference it before useThemeSync runs. */
function ensureMatchUIThemeDefined(): void {
  if (definedThemes.has('match-ui')) return
  defineMatchUITheme(buildMatchUIColors('stone', 'amber'))
}

function buildMatchUIColors(neutral: string, primary: string): Record<string, string> {
  const bg = twHex(neutral, 900)
  const fg = twHex(neutral, 100)
  return {
    'editor.background': bg,
    'editor.foreground': fg,
    'editorCursor.foreground': twHex(primary, 400),
    'editorLineNumber.foreground': twHex(neutral, 500),
    'editorLineNumber.activeForeground': fg,
    'editorWidget.background': twHex(neutral, 800),
    'editorSuggestWidget.background': twHex(neutral, 800),
    'editor.selectionBackground': twHexAlpha(primary, 800, 0.5),
    'editor.lineHighlightBackground': twHexAlpha(neutral, 800, 0.3)
  }
}

/** Load a community theme's data (lazy, cached). Returns undefined for built-in themes. */
async function loadThemeData(
  themeId: string
): Promise<monaco.editor.IStandaloneThemeData | undefined> {
  if (loadedThemeData.has(themeId)) return loadedThemeData.get(themeId)
  const displayName = (themeList as Record<string, string>)[themeId]
  if (!displayName) return undefined
  const key = `../../../node_modules/monaco-themes/themes/${displayName}.json`
  const loader = themeModules[key]
  if (!loader) return undefined
  const mod = await loader()
  // Vite may expose JSON as mod.default (production) or as the module itself (dev)
  const data = (mod.default ?? mod) as unknown as monaco.editor.IStandaloneThemeData
  if (data?.rules) {
    loadedThemeData.set(themeId, data)
    return data
  }
  return undefined
}

export async function applyMonacoTheme(themeId: string): Promise<void> {
  if (!definedThemes.has(themeId)) {
    const data = await loadThemeData(themeId)
    if (data) {
      monaco.editor.defineTheme(themeId, data)
      definedThemes.add(themeId)
    }
  }
  monaco.editor.setTheme(themeId)
}

// Built-in themes first, then all community themes alphabetically
export const MONACO_THEMES: { label: string; value: string }[] = [
  { label: 'Dark', value: 'vs-dark' },
  { label: 'Light', value: 'vs' },
  { label: 'High Contrast', value: 'hc-black' },
  ...Object.entries(themeList as Record<string, string>)
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([value, label]) => ({ label, value }))
]

// ── Match UI theme ──────────────────────────────────────────────────────────

/**
 * Generate a Monaco theme derived from the active neutral + primary palette
 * and apply it. Reads colors directly from tailwindcss/colors (no CSS var
 * resolution — eliminates timing issues with @unhead style injection).
 */
export function applyMatchUITheme(neutral: string, primary: string): void {
  defineMatchUITheme(buildMatchUIColors(neutral, primary))
  monaco.editor.setTheme('match-ui')
}

ensureMatchUIThemeDefined()

// ── Settings JSON schema ────────────────────────────────────────────────────

/**
 * Build a JSON Schema object from SETTINGS_METADATA and register it with
 * Monaco's JSON language service. This provides autocomplete, enum validation,
 * and hover tooltips when settings.json is open in the editor.
 */
export function registerSettingsJsonSchema(): void {
  const properties: Record<string, object> = {}

  for (const meta of SETTINGS_METADATA) {
    const key = meta.key as string
    const prop: Record<string, unknown> = { description: meta.description }

    switch (meta.valueType) {
      case 'boolean':
        prop.type = 'boolean'
        break
      case 'number':
        prop.type = 'number'
        if (meta.min !== undefined) prop.minimum = meta.min
        if (meta.max !== undefined) prop.maximum = meta.max
        if (meta.enum) prop.enum = meta.enum.map(Number)
        break
      case 'string':
        prop.type = 'string'
        if (meta.enum) prop.enum = [...meta.enum]
        break
      case 'string[]':
        prop.type = 'array'
        prop.items = { type: 'string' }
        break
      case 'record':
        prop.type = 'object'
        prop.additionalProperties = { type: 'string' }
        break
    }

    properties[key] = prop
  }

  const schema = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    title: 'AllUrBase Settings',
    additionalProperties: false,
    properties
  }

  monacoJson.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: true,
    schemas: [
      {
        uri: 'allurbase://settings-schema.json',
        fileMatch: ['**/allurbase/settings.json'],
        schema
      }
    ]
  })
}
