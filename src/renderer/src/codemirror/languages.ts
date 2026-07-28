/**
 * CodeMirror language registry — extension → language id → lazily-loaded
 * `LanguageSupport`.
 *
 * The previous engine shipped every language it knew about in one bundle. CodeMirror's
 * grammars are separate packages, so the registry here only maps a language
 * *id* eagerly; the parser itself is pulled in by dynamic `import()` the first
 * time a file of that type is opened. Loaders are memoised, so a second file of
 * the same language reuses the resolved extension.
 *
 * Coverage mirrors the alias table in `@renderer/utils/shiki.ts` (which drives
 * inline previews in chat/explorer) so the two engines agree on what a file is.
 */

import { StreamLanguage, type LanguageSupport } from '@codemirror/language'
import type { Extension } from '@codemirror/state'

export const LANGUAGE_IDS = [
  'typescript',
  'tsx',
  'javascript',
  'jsx',
  'json',
  'css',
  'scss',
  'sass',
  'html',
  'markdown',
  'yaml',
  'python',
  'rust',
  'vue',
  'shell',
  'plaintext'
] as const

export type LanguageId = (typeof LANGUAGE_IDS)[number]

/**
 * File extension (lower-case, no dot) → language id.
 *
 * Keep in sync with `LANG_ALIASES` in `@renderer/utils/shiki.ts`.
 */
const EXTENSION_LANGUAGES: Record<string, LanguageId> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  css: 'css',
  scss: 'scss',
  sass: 'sass',
  // No dedicated Less grammar in CM6 — the CSS parser is a close-enough superset.
  less: 'css',
  html: 'html',
  htm: 'html',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  yaml: 'yaml',
  yml: 'yaml',
  py: 'python',
  pyi: 'python',
  pyw: 'python',
  rs: 'rust',
  vue: 'vue',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell'
}

/**
 * Filenames (lower-case, no extension of their own) that imply a language.
 * Matched before the extension table so `Dockerfile`-style names still resolve.
 */
const FILENAME_LANGUAGES: Record<string, LanguageId> = {
  '.bashrc': 'shell',
  '.zshrc': 'shell',
  '.profile': 'shell',
  '.babelrc': 'json',
  '.eslintrc': 'json',
  '.prettierrc': 'json'
}

/** Strip directories from an OS path (handles both separators). */
function basename(filepath: string): string {
  const normalised = filepath.replace(/\\/g, '/')
  return normalised.slice(normalised.lastIndexOf('/') + 1)
}

/** Resolve the language id for a file path; `plaintext` when unrecognised. */
export function languageIdFromPath(filepath: string): LanguageId {
  const name = basename(filepath).toLowerCase()
  const byName = FILENAME_LANGUAGES[name]
  if (byName) return byName

  const dot = name.lastIndexOf('.')
  if (dot <= 0) return 'plaintext'
  return EXTENSION_LANGUAGES[name.slice(dot + 1)] ?? 'plaintext'
}

/** True when `id` is a language this registry can load. */
export function isLanguageId(id: string): id is LanguageId {
  return (LANGUAGE_IDS as readonly string[]).includes(id)
}

type Loader = () => Promise<Extension>

const LOADERS: Record<LanguageId, Loader> = {
  typescript: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  tsx: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  jsx: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  json: async () => (await import('@codemirror/lang-json')).json(),
  css: async () => (await import('@codemirror/lang-css')).css(),
  scss: async () => (await import('@codemirror/lang-sass')).sass({ indented: false }),
  sass: async () => (await import('@codemirror/lang-sass')).sass({ indented: true }),
  html: async () => (await import('@codemirror/lang-html')).html(),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  python: async () => (await import('@codemirror/lang-python')).python(),
  rust: async () => (await import('@codemirror/lang-rust')).rust(),
  vue: async () => (await import('@codemirror/lang-vue')).vue(),
  shell: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell),
  plaintext: async () => []
}

const resolved = new Map<LanguageId, Promise<Extension>>()

/**
 * Load (and memoise) the CodeMirror extension for a language id.
 *
 * Returns an empty extension for `plaintext` and for ids the registry does not
 * know — callers can always `await` this without branching.
 */
export function loadLanguage(id: LanguageId): Promise<Extension> {
  const loader = LOADERS[id]
  if (!loader) return Promise.resolve([])

  let pending = resolved.get(id)
  if (!pending) {
    pending = loader().catch((err) => {
      // A failed grammar chunk should degrade to plaintext, not break the tab.
      console.error(`[codemirror] failed to load language "${id}"`, err)
      resolved.delete(id)
      return [] as Extension
    })
    resolved.set(id, pending)
  }
  return pending
}

/** Convenience: detect from a path and load in one step. */
export function loadLanguageForPath(filepath: string): Promise<Extension> {
  return loadLanguage(languageIdFromPath(filepath))
}

export type { LanguageSupport }
