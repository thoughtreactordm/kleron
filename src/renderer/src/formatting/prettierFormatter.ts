/**
 * Prettier formatting — string in, string out.
 *
 * Implementation notes:
 * - Uses Prettier's standalone (browser) build — no Node APIs required.
 * - Each parser plugin is imported lazily so the heavy WASM / parse tables are
 *   only loaded once per session rather than at startup.
 * - Project config arrives via `applyProjectConfig`; the renderer cannot read
 *   the filesystem itself, so the main process resolves `.prettierrc` for us.
 * - Errors are swallowed silently so a formatter failure never prevents saving.
 */

import type { Options as PrettierOptions } from 'prettier'
import * as prettierStandalone from 'prettier/standalone'

// ── Language → Prettier parser mapping ────────────────────────────────────────

/** Editor language IDs that we support via Prettier. */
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
 * Format `source` using Prettier for the given language ID. Returns the
 * formatted string, or undefined if formatting fails or the language is
 * unsupported.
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

export async function formatCode(source: string, languageId: string): Promise<string> {
  const result = await formatWithPrettier(source, languageId)
  return result ?? source
}
