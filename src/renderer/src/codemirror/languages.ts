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
  'svelte',
  'astro',
  'shell',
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
  'dockerfile',
  'xml',
  'perl',
  'powershell',
  'gdscript',
  'gdshader',
  'gdresource',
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
  svelte: 'svelte',
  astro: 'astro',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  go: 'go',
  php: 'php',
  phtml: 'php',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  java: 'java',
  cs: 'csharp',
  m: 'objective-c',
  mm: 'objective-c',
  kt: 'kotlin',
  kts: 'kotlin',
  scala: 'scala',
  sc: 'scala',
  rb: 'ruby',
  erb: 'ruby',
  sql: 'sql',
  toml: 'toml',
  swift: 'swift',
  lua: 'lua',
  dockerfile: 'dockerfile',
  xml: 'xml',
  xsl: 'xml',
  xsd: 'xml',
  svg: 'xml',
  wsdl: 'xml',
  pl: 'perl',
  pm: 'perl',
  ps1: 'powershell',
  psm1: 'powershell',
  psd1: 'powershell',
  gd: 'gdscript',
  gdshader: 'gdshader',
  gdshaderinc: 'gdshader',
  // Godot's INI-with-sections resource family. `project.godot` is caught by the
  // `godot` extension, so it needs no `FILENAME_LANGUAGES` row of its own.
  tscn: 'gdresource',
  tres: 'gdresource',
  godot: 'gdresource',
  import: 'gdresource'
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
  '.prettierrc': 'json',
  dockerfile: 'dockerfile',
  makefile: 'shell',
  gemfile: 'ruby',
  'cargo.toml': 'toml',
  'go.mod': 'plaintext',
  'go.sum': 'plaintext'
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

// ---------------------------------------------------------------------------
// LSP language id — decoupled from the highlighting registry
// ---------------------------------------------------------------------------

/**
 * Filenames whose LSP language id differs from the highlighting id (or has
 * no highlighting id at all). Checked first by `lspLanguageIdFromPath`.
 */
const LSP_FILENAME_OVERRIDES: Record<string, string> = {
  'go.mod': 'go.mod',
  'go.sum': 'go.sum',
  makefile: 'makefile'
}

/**
 * Resolve the *LSP* language id for a file path.
 *
 * Unlike `languageIdFromPath` (which returns a closed `LanguageId` for
 * highlighting and falls back to `'plaintext'`), this returns any string
 * the LSP spec might use. For known languages the two agree; for unknown
 * extensions this returns the extension itself, so a user server declaring
 * `languageIds: ['nim']` matches a `.nim` file even without a grammar.
 */
export function lspLanguageIdFromPath(filepath: string): string {
  const name = basename(filepath).toLowerCase()

  const lspByName = LSP_FILENAME_OVERRIDES[name]
  if (lspByName) return lspByName

  const byName = FILENAME_LANGUAGES[name]
  if (byName) return byName

  const dot = name.lastIndexOf('.')
  if (dot <= 0) return 'plaintext'

  const ext = name.slice(dot + 1)
  return EXTENSION_LANGUAGES[ext] ?? ext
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
  // No dedicated Svelte/Astro grammar in CM6 — HTML parses markup plus embedded
  // <script> and <style> blocks cleanly while keeping their distinct language ids.
  svelte: async () => (await import('@codemirror/lang-html')).html(),
  astro: async () => (await import('@codemirror/lang-html')).html(),
  shell: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell),
  go: async () => (await import('@codemirror/lang-go')).go(),
  php: async () => (await import('@codemirror/lang-php')).php(),
  c: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).c),
  cpp: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).cpp),
  java: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).java),
  csharp: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).csharp),
  'objective-c': async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).objectiveC),
  kotlin: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).kotlin),
  scala: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).scala),
  ruby: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/ruby')).ruby),
  sql: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/sql')).standardSQL),
  toml: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/toml')).toml),
  swift: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/swift')).swift),
  lua: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/lua')).lua),
  dockerfile: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile),
  xml: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/xml')).xml),
  perl: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/perl')).perl),
  powershell: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/powershell')).powerShell),
  // Godot's three grammars live behind one module, so removing Godot support is
  // deleting `languages/gdscript.ts` and these rows.
  gdscript: async () => (await import('./languages/gdscript')).gdscript(),
  gdshader: async () => (await import('./languages/gdscript')).gdshader(),
  gdresource: async () => (await import('./languages/gdscript')).gdresource(),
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
