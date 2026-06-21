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
import 'monaco-editor/esm/vs/basic-languages/rust/rust.contribution'
import themeList from '../../../node_modules/monaco-themes/themes/themelist.json'
import { twHex, twHexAlpha } from '@renderer/utils/cssColor'
import { SETTINGS_METADATA } from '@shared/settings'
import { configureTypeScriptDefaults } from './monaco/tsConfig'

// Use local node_modules — not CDN
loader.config({ monaco })

// Configure the TypeScript language service (autocomplete, inlay hints,
// semantic tokenization, diagnostics) before any editor is created.
configureTypeScriptDefaults()

// Lazy-load community theme JSON files (relative to this file → project root node_modules)
// In dev mode Vite exposes JSON directly; in production it wraps in { default: ... }
const themeModules = import.meta.glob<
  monaco.editor.IStandaloneThemeData & { default?: monaco.editor.IStandaloneThemeData }
>('../../../node_modules/monaco-themes/themes/*.json')

const BUILTIN_THEMES = new Set<string>(['vs', 'vs-dark', 'hc-black'])
const definedThemes = new Set<string>(BUILTIN_THEMES)

/** Cache of loaded community theme data for use as Match UI base. */
const loadedThemeData = new Map<string, monaco.editor.IStandaloneThemeData>()

function defineMatchUITheme(
  colors: Record<string, string>,
  builtinBase: monaco.editor.BuiltinTheme,
  communityBase?: monaco.editor.IStandaloneThemeData
): void {
  const baseRules = communityBase?.rules ?? []
  monaco.editor.defineTheme('match-ui', {
    base: communityBase?.base ?? builtinBase,
    inherit: true,
    rules: augmentRulesForMonarch(baseRules),
    colors: { ...(communityBase?.colors ?? {}), ...colors }
  })
  definedThemes.add('match-ui')
}

/** Pre-define match-ui with stone/amber fallbacks so editors can reference it before useThemeSync runs. */
function ensureMatchUIThemeDefined(): void {
  if (definedThemes.has('match-ui')) return
  defineMatchUITheme(buildMatchUIColors('stone', 'amber'), 'vs-dark')
}

function buildMatchUIColors(
  neutral: string,
  primary: string,
  oled = false,
  dim = false
): Record<string, string> {
  // Dim takes precedence over OLED — when dim is on, OLED is suppressed.
  const bg = dim ? twHex(neutral, 950) : oled ? '#000000' : twHex(neutral, 900)
  const bg950 = oled && !dim ? '#000000' : twHex(neutral, 950)
  const fg = twHex(neutral, 100)
  // Dim and OLED both deepen surface/border one shade.
  const deepen = oled || dim
  const border = deepen ? twHex(neutral, 800) : twHex(neutral, 700)
  const subtle = deepen ? twHex(neutral, 900) : twHex(neutral, 800)
  const muted = twHex(neutral, 500)
  const accent = twHex(primary, 400)

  return {
    // Editor core
    'editor.background': bg,
    'editor.foreground': fg,
    'editorCursor.foreground': accent,
    'editor.selectionBackground': twHexAlpha(primary, 800, 0.5),
    'editor.inactiveSelectionBackground': twHexAlpha(primary, 800, 0.3),
    'editor.lineHighlightBackground': twHexAlpha(neutral, 800, 0.3),
    'editor.lineHighlightBorder': twHexAlpha(neutral, 700, 0.3),

    // Line numbers & gutter
    'editorLineNumber.foreground': muted,
    'editorLineNumber.activeForeground': fg,
    'editorGutter.background': bg,

    // Indent guides & brackets
    'editorIndentGuide.background': twHexAlpha(neutral, 700, 0.3),
    'editorIndentGuide.activeBackground': twHexAlpha(neutral, 600, 0.5),
    'editorBracketMatch.background': twHexAlpha(primary, 700, 0.3),
    'editorBracketMatch.border': accent,

    // Widgets & popups
    'editorWidget.background': subtle,
    'editorWidget.border': border,
    'editorSuggestWidget.background': subtle,
    'editorSuggestWidget.border': border,
    'editorSuggestWidget.selectedBackground': twHexAlpha(primary, 800, 0.4),
    'editorHoverWidget.background': subtle,
    'editorHoverWidget.border': border,

    // Scrollbar
    'scrollbar.shadow': bg950,
    'scrollbarSlider.background': twHexAlpha(neutral, 600, 0.3),
    'scrollbarSlider.hoverBackground': twHexAlpha(neutral, 500, 0.5),
    'scrollbarSlider.activeBackground': twHexAlpha(primary, 600, 0.5),

    // Minimap
    'minimap.background': bg950,
    'minimapSlider.background': twHexAlpha(neutral, 600, 0.2),
    'minimapSlider.hoverBackground': twHexAlpha(neutral, 500, 0.3),
    'minimapSlider.activeBackground': twHexAlpha(primary, 600, 0.3),

    // Overview ruler (scrollbar annotations)
    'editorOverviewRuler.border': border,

    // Peek view
    'peekView.border': accent,
    'peekViewEditor.background': bg950,
    'peekViewResult.background': subtle,
    'peekViewTitle.background': subtle,

    // Diff editor
    'diffEditor.insertedTextBackground': twHexAlpha(primary, 900, 0.2),
    'diffEditor.removedTextBackground': twHexAlpha(neutral, 600, 0.15),

    // Find / search
    'editor.findMatchBackground': twHexAlpha(primary, 700, 0.4),
    'editor.findMatchHighlightBackground': twHexAlpha(primary, 800, 0.25),

    // Word highlight
    'editor.wordHighlightBackground': twHexAlpha(primary, 800, 0.25),
    'editor.wordHighlightStrongBackground': twHexAlpha(primary, 700, 0.35)
  }
}

// ── TextMate → Monarch rule augmentation ���───────────────────────────────
//
// Community themes (from monaco-themes) use TextMate scope names in their
// token rules (e.g. "entity.name.tag").  Monaco's Monarch tokenizers for
// HTML and CSS produce entirely different token names (e.g. "tag.html").
// Rule matching is prefix-based in the dot hierarchy, so "entity.name.tag"
// never matches "tag.html".  JS/TS tokens happen to use the same simple
// names ("keyword", "string") so they match fine.
//
// We fix this by scanning community rules and adding Monarch-compatible
// aliases so that HTML templates and CSS blocks pick up the right colors.

const TEXTMATE_TO_MONARCH: [source: string, target: string][] = [
  ['entity.name.tag', 'tag'],
  ['entity.other.attribute-name', 'attribute.name'],
  ['string', 'attribute.value'],
  ['constant.numeric', 'attribute.value.number']
]

function augmentRulesForMonarch(
  rules: monaco.editor.ITokenThemeRule[]
): monaco.editor.ITokenThemeRule[] {
  const extra: monaco.editor.ITokenThemeRule[] = []
  for (const rule of rules) {
    for (const [source, target] of TEXTMATE_TO_MONARCH) {
      if (rule.token === source) {
        extra.push({ ...rule, token: target })
      }
    }
  }
  return extra.length ? [...rules, ...extra] : rules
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
      monaco.editor.defineTheme(themeId, {
        ...data,
        rules: augmentRulesForMonarch(data.rules)
      })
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
 * and apply it. When a base editor theme is provided, its syntax-highlighting
 * rules are preserved so the user gets their chosen theme's colors for code
 * tokens while editor chrome (background, gutter, scrollbars, etc.) is
 * derived from the UI palette.
 */
export async function applyMatchUITheme(
  neutral: string,
  primary: string,
  editorThemeId?: string,
  oled = false,
  dim = false
): Promise<void> {
  // Determine the Monaco base theme (vs, vs-dark, hc-black) and optional
  // community theme data for syntax-highlighting rules.
  let builtinBase: monaco.editor.BuiltinTheme = 'vs-dark'
  let communityBase: monaco.editor.IStandaloneThemeData | undefined

  if (editorThemeId) {
    if (BUILTIN_THEMES.has(editorThemeId)) {
      builtinBase = editorThemeId as monaco.editor.BuiltinTheme
    } else {
      communityBase = await loadThemeData(editorThemeId)
      if (communityBase) builtinBase = communityBase.base
    }
  }

  defineMatchUITheme(buildMatchUIColors(neutral, primary, oled, dim), builtinBase, communityBase)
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
    title: 'Kleron Settings',
    additionalProperties: false,
    properties
  }

  monacoJson.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: true,
    schemas: [
      {
        uri: 'kleron://settings-schema.json',
        fileMatch: ['**/kleron/settings.json'],
        schema
      }
    ]
  })
}
