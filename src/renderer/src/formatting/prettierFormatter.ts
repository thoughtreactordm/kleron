/**
 * Prettier formatting — string in, string out.
 *
 * Implementation notes:
 * - A file on disk formats in main with its own project's Prettier
 *   (`formatterPrettierFormat`), so the result matches the project's CLI and
 *   editors exactly: version, config, overrides, plugins and ignore files.
 * - A project with no Prettier installed, or a buffer with no path, formats
 *   here with Prettier's standalone (browser) build, on Prettier's own defaults
 *   plus the nearest plain config file main found.
 * - Each parser plugin is imported lazily so the heavy WASM / parse tables are
 *   only loaded once per session rather than at startup.
 * - Errors are logged and the source comes back unchanged, so a formatter
 *   failure never prevents saving.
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
  vue: 'vue',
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
    case 'vue':
      // The vue parser embeds TS and CSS blocks too.
      keys.push('html', 'estree', 'typescript', 'babel', 'postcss')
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

// ── Core format helper ────────────────────────────────────────────────────────

/**
 * Format `source` using Prettier for the given language ID. Returns the
 * formatted string, or undefined if formatting fails or the language is
 * unsupported.
 */
async function formatWithPrettier(
  source: string,
  languageId: string,
  config: PrettierOptions
): Promise<string | undefined> {
  if (!SUPPORTED_LANGUAGES.includes(languageId as SupportedLanguage)) return undefined

  const parser = LANGUAGE_TO_PARSER[languageId as SupportedLanguage]

  try {
    const plugins = await loadPluginsForParser(parser)
    // No defaults of our own: what the project doesn't set is Prettier's default, as on its CLI.
    const formatted = await prettierStandalone.format(source, { ...config, parser, plugins })
    return formatted
  } catch (err) {
    console.warn(`[prettierFormatter] Formatting failed for parser "${parser}":`, err)
    return undefined
  }
}

export async function formatCode(
  source: string,
  languageId: string,
  filePath?: string
): Promise<string> {
  if (!SUPPORTED_LANGUAGES.includes(languageId as SupportedLanguage)) return source
  let config: PrettierOptions = {}
  if (filePath) {
    const result = await window.api.formatterPrettierFormat(source, filePath)
    if ('fallback' in result) {
      config = (result.config ?? {}) as PrettierOptions
    } else if (result.ok) {
      return result.code
    } else {
      console.warn(`[prettierFormatter] ${filePath}: ${result.error}`)
      return source
    }
  }
  const result = await formatWithPrettier(source, languageId, config)
  return result ?? source
}
