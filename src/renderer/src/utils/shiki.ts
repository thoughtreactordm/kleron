import { ref, readonly } from 'vue'
import { getSingletonHighlighter } from 'shiki'
import type { BundledLanguage, BundledTheme, Highlighter } from 'shiki'
import { buildShikiTheme } from '@renderer/codemirror/theme/shikiTheme'
import type { ThemeVariant } from '@renderer/codemirror/theme/roles'
import type { ResolvedTokens } from '@shared/theme'

/**
 * The grammars Kleron highlights. None is loaded up front: each loads the first
 * time something asks for it ({@link loadShikiLanguage}), so boot pays for the
 * highlighter core and no grammars (spec-codebase-hardening C1).
 */
export const SHIKI_LANGUAGES: BundledLanguage[] = [
  'typescript',
  'javascript',
  'vue',
  'svelte',
  'astro',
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
  jsonc: 'json',
  json5: 'json',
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
      langs: []
    })
  }
  return highlighterPromise
}

const _themeEpoch = ref(0)
/**
 * Bumps each time a Shiki theme is published, including a reload under an
 * unchanged name. Renders that cache highlighted HTML key on this alongside
 * {@link currentTheme}, which alone misses a theme switch that keeps the same
 * palette + variant.
 */
export const themeEpoch = readonly(_themeEpoch)

/**
 * Load the Shiki theme for a Kleron syntax palette + variant and return its
 * name. It is not live until {@link publishShikiTheme}: call that once every
 * renderer that bakes the theme in (markdown-it) is re-registered, or a render
 * flush in between caches HTML drawn with the old theme under the new key.
 *
 * Themes are registered under `kleron-<palette>-<variant>`; a *changed*
 * appearance (different neutral, so a different preview background) reloads
 * it under the same name.
 */
export async function loadShikiTheme(
  paletteId: string,
  variant: ThemeVariant,
  tokens?: ResolvedTokens
): Promise<string> {
  const theme = buildShikiTheme(paletteId, variant, tokens)
  const highlighter = await getHighlighter()

  // Always reload: `loadTheme` replaces an existing registration of the same
  // name, and the name only encodes palette + variant — switching theme or
  // overriding a surface changes the background under an unchanged name.
  await highlighter.loadTheme(theme as Parameters<Highlighter['loadTheme']>[0])
  return theme.name
}

/** Make a theme loaded by {@link loadShikiTheme} current, re-rendering its consumers. */
export function publishShikiTheme(name: string): void {
  _currentTheme.value = name
  _themeEpoch.value++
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

const loadedLanguages = new Set<BundledLanguage>()
const failedLanguages = new Set<BundledLanguage>()
const pendingLanguages = new Map<BundledLanguage, Promise<boolean>>()

const _grammarEpoch = ref(0)
/**
 * Bumps each time a grammar finishes loading. Synchronous renders (markdown)
 * draw a not-yet-loaded language as plain text; reading this ref makes them
 * re-run, highlighted, once the grammar arrives.
 */
export const grammarEpoch = readonly(_grammarEpoch)

/**
 * Load the grammar for `lang` (an id, alias or extension) once and cache it.
 * Resolves to the canonical language when it is ready to highlight, or null
 * when Kleron has no grammar for it or the grammar failed to load (logged; the
 * code stays plain). Never rejects.
 */
export function loadShikiLanguage(lang: string): Promise<BundledLanguage | null> {
  const known = knownShikiLanguage(lang)
  if (!known || failedLanguages.has(known)) return Promise.resolve(null)
  if (loadedLanguages.has(known)) return Promise.resolve(known)
  let pending = pendingLanguages.get(known)
  if (!pending) {
    pending = getHighlighter()
      .then((highlighter) => highlighter.loadLanguage(known))
      .then(() => {
        loadedLanguages.add(known)
        _grammarEpoch.value++
        return true
      })
      .catch((err: unknown) => {
        failedLanguages.add(known)
        console.warn('[shiki] grammar failed to load, its code stays plain', { lang: known, err })
        return false
      })
      .finally(() => pendingLanguages.delete(known))
    pendingLanguages.set(known, pending)
  }
  return pending.then((ok) => (ok ? known : null))
}

/**
 * The language a synchronous renderer should highlight `lang` as right now:
 * its grammar when loaded, else `text` (Shiki's built-in plain grammar) while
 * the grammar loads in the background — {@link grammarEpoch} then re-runs the
 * render.
 */
export function highlightLanguageNow(lang: string): string {
  const known = knownShikiLanguage(lang)
  if (!known) return 'text'
  if (loadedLanguages.has(known)) return known
  void loadShikiLanguage(known)
  return 'text'
}
