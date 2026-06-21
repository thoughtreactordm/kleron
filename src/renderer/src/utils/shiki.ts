import { ref, readonly } from 'vue'
import { getSingletonHighlighter } from 'shiki'
import type { BundledLanguage, BundledTheme, Highlighter } from 'shiki'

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
  'diff'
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
  htm: 'html'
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
  langAlias: { jsonc: 'json', json5: 'json' },
  // `text` is Shiki's built-in no-highlight grammar (always available without
  // loading); it isn't in the `BundledLanguage` union, hence the cast.
  fallbackLanguage: 'text' as BundledLanguage
}

const DEFAULT_THEME: BundledTheme = 'one-dark-pro'

const MONACO_TO_SHIKI: Record<string, BundledTheme> = {
  'vs-dark': 'dark-plus',
  vs: 'light-plus',
  'hc-black': 'github-dark-high-contrast',
  dracula: 'dracula',
  'github-dark': 'github-dark',
  'github-light': 'github-light',
  github: 'github-light',
  monokai: 'monokai',
  'monokai-bright': 'monokai',
  'night-owl': 'night-owl',
  nord: 'nord',
  'solarized-dark': 'solarized-dark',
  'solarized-light': 'solarized-light',
  'oceanic-next': 'material-theme-ocean',
  'tomorrow-night': 'vitesse-dark',
  'tomorrow-night-blue': 'tokyo-night',
  'tomorrow-night-bright': 'vitesse-dark',
  'tomorrow-night-eighties': 'vitesse-dark',
  tomorrow: 'vitesse-light',
  cobalt: 'night-owl',
  cobalt2: 'night-owl',
  'chrome-devtools': 'light-plus',
  'clouds-midnight': 'dark-plus',
  sunburst: 'ayu-dark',
  'upstream-sunburst': 'ayu-dark',
  twilight: 'ayu-dark',
  'vibrant-ink': 'synthwave-84',
  blackboard: 'dark-plus',
  'espresso-libre': 'monokai',
  'pastels-on-dark': 'catppuccin-mocha',
  'birds-of-paradise': 'everforest-dark',
  dawn: 'rose-pine-dawn',
  idle: 'min-light',
  lazy: 'min-dark',
  amy: 'poimandres'
}

const _currentTheme = ref<BundledTheme>(DEFAULT_THEME)
export const currentTheme = readonly(_currentTheme)

let highlighterPromise: Promise<Highlighter> | null = null

export function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = getSingletonHighlighter({
      themes: [DEFAULT_THEME],
      langs: SHIKI_LANGUAGES
    })
  }
  return highlighterPromise
}

export async function syncShikiTheme(monacoThemeId: string): Promise<void> {
  const shikiTheme = MONACO_TO_SHIKI[monacoThemeId] ?? DEFAULT_THEME
  if (shikiTheme === _currentTheme.value) return

  const highlighter = await getHighlighter()
  const loaded = highlighter.getLoadedThemes() as string[]
  if (!loaded.includes(shikiTheme)) {
    await highlighter.loadTheme(shikiTheme)
  }
  _currentTheme.value = shikiTheme
}

export function resolveLanguage(lang: string): BundledLanguage {
  const normalized = lang.toLowerCase().replace(/^\./, '')
  if (LANG_ALIASES[normalized]) return LANG_ALIASES[normalized]
  if (SHIKI_LANGUAGES.includes(normalized as BundledLanguage)) {
    return normalized as BundledLanguage
  }
  return 'bash'
}
