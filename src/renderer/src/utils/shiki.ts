import { ref, readonly } from 'vue'
import { getSingletonHighlighter } from 'shiki'
import type { BundledLanguage, BundledTheme, Highlighter } from 'shiki'
import { buildShikiTheme } from '@renderer/codemirror/theme/shikiTheme'
import type { ThemeVariant } from '@renderer/codemirror/theme/roles'
import type { ResolvedTokens } from '@shared/theme'

export const SHIKI_LANGUAGES: BundledLanguage[] = [
  'typescript',
  'javascript',
  'vue',
  'json',
  'css',
  'html',
  'markdown',
  'yaml',
  'python',
  'rust',
  'bash',
  'diff',
  'go',
  'php',
  'c',
  'cpp',
  'java',
  'csharp',
  'objective-c',
  'kotlin',
  'scala',
  'ruby',
  'sql',
  'toml',
  'swift',
  'lua',
  'docker',
  'xml',
  'perl',
  'powershell',
  'gdscript',
  'gdshader',
  'gdresource'
]

const LANG_ALIASES: Record<string, BundledLanguage> = {
  ts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  tsx: 'typescript',
  md: 'markdown',
  yml: 'yaml',
  sh: 'bash',
  zsh: 'bash',
  py: 'python',
  rs: 'rust',
  htm: 'html',
  rb: 'ruby',
  kt: 'kotlin',
  kts: 'kotlin',
  cs: 'csharp',
  'c#': 'csharp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  h: 'c',
  m: 'objective-c',
  objc: 'objective-c',
  sc: 'scala',
  pl: 'perl',
  pm: 'perl',
  ps1: 'powershell',
  dockerfile: 'docker',
  phtml: 'php',
  gd: 'gdscript',
  gdshaderinc: 'gdshader',
  tscn: 'gdresource',
  tres: 'gdresource',
  godot: 'gdresource',
  import: 'gdresource'
}

/**
 * Options handed to `@shikijs/markdown-it`'s `fromHighlighter` at every call
 * site. Without these, a fence whose language isn't in {@link SHIKI_LANGUAGES}
 * makes Shiki throw mid-render, which the doc renderers' try/catch swallows into
 * a full-document plaintext dump. `langAlias` maps near-misses onto loaded
 * grammars; `fallbackLanguage` renders any remaining unknown lang as plain
 * (uncolored) code instead of poisoning the whole document.
 */
export const MARKDOWN_HIGHLIGHT_OPTIONS = {
  langAlias: { jsonc: 'json', json5: 'json', dockerfile: 'docker' },
  // `text` is Shiki's built-in no-highlight grammar (always available without
  // loading); it isn't in the `BundledLanguage` union, hence the cast.
  fallbackLanguage: 'text' as BundledLanguage
}

// Shiki renders every code preview *outside* the editor — chat blocks, file
// references, the explorer preview. It used to map the editor's theme id onto the
// nearest bundled Shiki theme, which is why a snippet in chat never quite
// matched the same file open in a tab. It now loads a theme generated from the
// same curated palette the editor uses (`codemirror/theme/roles.ts`), so the
// two match by construction rather than by approximation.

const FALLBACK_THEME: BundledTheme = 'one-dark-pro'

const _currentTheme = ref<string>(FALLBACK_THEME)
export const currentTheme = readonly(_currentTheme)

let highlighterPromise: Promise<Highlighter> | null = null

export function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = getSingletonHighlighter({
      themes: [FALLBACK_THEME],
      langs: SHIKI_LANGUAGES
    })
  }
  return highlighterPromise
}

/**
 * Load and select the Shiki theme for a Kleron syntax palette + variant.
 *
 * Themes are registered under `kleron-<palette>-<variant>`; re-selecting an
 * already-loaded one is a no-op, but a *changed* appearance (different neutral,
 * so a different preview background) reloads it under the same name.
 */
export async function syncShikiTheme(
  paletteId: string,
  variant: ThemeVariant,
  tokens?: ResolvedTokens
): Promise<void> {
  const theme = buildShikiTheme(paletteId, variant, tokens)
  const highlighter = await getHighlighter()

  // Always reload: `loadTheme` replaces an existing registration of the same
  // name, and the name only encodes palette + variant — switching theme or
  // overriding a surface changes the background under an unchanged name.
  await highlighter.loadTheme(theme as Parameters<Highlighter['loadTheme']>[0])
  _currentTheme.value = theme.name
}

/**
 * The loaded Shiki grammar for `lang`, or null when there is none.
 *
 * Distinct from {@link resolveLanguage}, which must always return *something*
 * because it feeds a highlighter call. Callers that are deciding whether to
 * claim a language at all — tagging an untagged LSP code block, say — need the
 * honest answer, since guessing `bash` for a Nim signature is worse than
 * leaving it unhighlighted.
 */
export function knownShikiLanguage(lang: string): BundledLanguage | null {
  const normalized = lang.toLowerCase().replace(/^\./, '')
  if (LANG_ALIASES[normalized]) return LANG_ALIASES[normalized]
  if (SHIKI_LANGUAGES.includes(normalized as BundledLanguage)) {
    return normalized as BundledLanguage
  }
  return null
}

export function resolveLanguage(lang: string): BundledLanguage {
  return knownShikiLanguage(lang) ?? 'bash'
}
