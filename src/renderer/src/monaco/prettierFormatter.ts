/**
 * Prettier document formatting provider for Monaco.
 *
 * Registers a DocumentFormattingEditProvider for each supported language so
 * that Shift+Alt+F ("Format Document"), format-on-save, and format-on-paste
 * all route through Prettier instead of Monaco's built-in formatters.
 *
 * Implementation notes:
 * - Uses Prettier's standalone (browser) build — no Node APIs required.
 * - Each parser plugin is imported lazily so the heavy WASM / parse tables are
 *   only loaded once per session rather than at startup.
 * - Config resolution: the renderer cannot read the filesystem directly, so
 *   we rely on sensible Prettier defaults.  If the project later exposes a
 *   preload IPC for reading .prettierrc we can wire that in here.
 * - Errors are swallowed silently so a formatter failure never prevents saving.
 */

import * as monaco from 'monaco-editor'
import type { IDisposable } from 'monaco-editor'
import type { Options as PrettierOptions } from 'prettier'
import * as prettierStandalone from 'prettier/standalone'

// ── Language → Prettier parser mapping ────────────────────────────────────────

/** Monaco language IDs that we support via Prettier. */
type SupportedLanguage =
  | 'typescript'
  | 'javascript'
  | 'json'
  | 'jsonc'
  | 'css'
  | 'scss'
  | 'less'
  | 'html'
  | 'vue'
  | 'markdown'
  | 'yaml'

const LANGUAGE_TO_PARSER: Record<SupportedLanguage, string> = {
  typescript: 'typescript',
  javascript: 'babel',
  json: 'json',
  jsonc: 'json',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  vue: 'html',
  markdown: 'markdown',
  yaml: 'yaml'
}

const SUPPORTED_LANGUAGES = Object.keys(LANGUAGE_TO_PARSER) as SupportedLanguage[]

// ── Plugin loader (lazy, cached) ──────────────────────────────────────────────

type PrettierPlugin = NonNullable<PrettierOptions['plugins']>[number]

/** Stable module-path keys used for the plugin cache. */
type PluginKey = 'estree' | 'babel' | 'typescript' | 'postcss' | 'html' | 'markdown' | 'yaml'

/** Cached plugin instances keyed by stable plugin name. */
const pluginCache = new Map<PluginKey, PrettierPlugin>()

async function loadPlugin(key: PluginKey): Promise<PrettierPlugin> {
  if (pluginCache.has(key)) return pluginCache.get(key)!

  let mod: { default?: PrettierPlugin }
  switch (key) {
    case 'estree':
      mod = await import('prettier/plugins/estree')
      break
    case 'babel':
      mod = await import('prettier/plugins/babel')
      break
    case 'typescript':
      mod = await import('prettier/plugins/typescript')
      break
    case 'postcss':
      mod = await import('prettier/plugins/postcss')
      break
    case 'html':
      mod = await import('prettier/plugins/html')
      break
    case 'markdown':
      mod = await import('prettier/plugins/markdown')
      break
    case 'yaml':
      mod = await import('prettier/plugins/yaml')
      break
  }

  // Prettier v3 standalone plugins export a default that IS the plugin object
  const plugin = (mod.default ?? mod) as PrettierPlugin
  pluginCache.set(key, plugin)
  return plugin
}

async function loadPluginsForParser(parser: string): Promise<PrettierPlugin[]> {
  const keys: PluginKey[] = []

  switch (parser) {
    case 'babel':
      keys.push('estree', 'babel')
      break
    case 'typescript':
      keys.push('estree', 'typescript')
      break
    case 'json':
      // JSON uses the Babel parser with the estree plugin
      keys.push('estree', 'babel')
      break
    case 'css':
    case 'scss':
    case 'less':
      keys.push('postcss')
      break
    case 'html':
      keys.push('html')
      break
    case 'markdown':
      keys.push('markdown')
      break
    case 'yaml':
      keys.push('yaml')
      break
  }

  return Promise.all(keys.map(loadPlugin))
}

// ── Sensible default options ─────────────────────────────────────────────────

const DEFAULT_OPTIONS: PrettierOptions = {
  semi: true,
  singleQuote: true,
  tabWidth: 2,
  useTabs: false,
  trailingComma: 'es5',
  printWidth: 100
}

let projectOptions: PrettierOptions = {}

export function applyProjectConfig(config: Record<string, unknown>): void {
  projectOptions = config as PrettierOptions
}

// ── Core format helper ────────────────────────────────────────────────────────

/**
 * Format `source` using Prettier for the given Monaco language ID.
 * Returns the formatted string, or undefined if formatting fails or the
 * language is unsupported.
 */
async function formatWithPrettier(source: string, languageId: string): Promise<string | undefined> {
  if (!SUPPORTED_LANGUAGES.includes(languageId as SupportedLanguage)) return undefined

  const parser = LANGUAGE_TO_PARSER[languageId as SupportedLanguage]

  try {
    const plugins = await loadPluginsForParser(parser)
    const formatted = await prettierStandalone.format(source, {
      ...DEFAULT_OPTIONS,
      ...projectOptions,
      parser,
      plugins
    })
    return formatted
  } catch (err) {
    console.warn(`[prettierFormatter] Formatting failed for parser "${parser}":`, err)
    return undefined
  }
}

// ── Monaco edit provider ──────────────────────────────────────────────────────

/**
 * Build a full-document text edit that replaces all content with formatted output.
 * Returns an empty array (no edits) when Prettier fails or output is unchanged.
 */
async function provideFormattingEdits(
  model: monaco.editor.ITextModel
): Promise<monaco.languages.TextEdit[]> {
  const source = model.getValue()
  const languageId = model.getLanguageId()
  const formatted = await formatWithPrettier(source, languageId)

  if (formatted === undefined || formatted === source) return []

  // Replace the entire document content
  const fullRange = model.getFullModelRange()
  return [{ range: fullRange, text: formatted }]
}

// ── Registration ──────────────────────────────────────────────────────────────

export function registerPrettierFormatter(): IDisposable {
  const provider: monaco.languages.DocumentFormattingEditProvider = {
    provideDocumentFormattingEdits(model, _options, token) {
      if (token.isCancellationRequested) return []
      return provideFormattingEdits(model)
    }
  }

  const disposables: IDisposable[] = []
  for (const language of SUPPORTED_LANGUAGES) {
    disposables.push(monaco.languages.registerDocumentFormattingEditProvider(language, provider))
  }

  return {
    dispose() {
      for (const d of disposables) d.dispose()
    }
  }
}

export async function formatCode(source: string, languageId: string): Promise<string> {
  const result = await formatWithPrettier(source, languageId)
  return result ?? source
}

export async function formatEditorContent(
  editor: monaco.editor.IStandaloneCodeEditor
): Promise<void> {
  const model = editor.getModel()
  if (!model) return

  const edits = await provideFormattingEdits(model)
  if (edits.length === 0) return

  // Use pushEditOperations so undo works correctly
  editor.pushUndoStop()
  model.pushEditOperations(
    [],
    edits.map((e) => ({
      range: e.range,
      text: e.text ?? '',
      forceMoveMarkers: true
    })),
    () => null
  )
  editor.pushUndoStop()
}
