// =============================================================================
// User-defined language servers — lsp.json loader
// =============================================================================
// Reads, validates, and converts user-authored `lsp.json` files into
// `LanguageServerConfig[]`. Two locations, merged by `mergeRegistries`:
//
//   1. `~/.config/kleron/lsp.json`  — global, per-user
//   2. `.kleron/lsp.json`           — per-project, git-tracked
//
// The project file overrides the global by `id`, following the same precedence
// the composed registry already uses (builtins < global < project).
//
// Node-only — no `electron` import — so it stays unit-testable.
// =============================================================================

import fs from 'fs'
import path from 'path'
import os from 'os'
import type { LspLanguageId } from '@shared/lsp'
import type { LanguageServerConfig } from './serverRegistry'
import type { LspTransportConfig } from './transport'
import { findExecutable } from './serverPaths'

// ---------------------------------------------------------------------------
// Schema — the serializable subset of LanguageServerConfig
// ---------------------------------------------------------------------------

export interface UserServerEntry {
  id: string
  /**
   * The executable to spawn. Required for a stdio server; ignored (and optional)
   * for a `tcp` one, which Kleron connects to rather than starts.
   */
  command?: string
  /**
   * How the server is reached. Absent means stdio — `command` is spawned. A
   * `tcp` entry connects to an already-running server on `host`/`port`.
   */
  transport?: LspTransportConfig
  args?: string[]
  /** Ergonomic front door — `.go`, `.py`, etc. Desugared into languageIds. */
  extensions?: string[]
  /** Direct language ids — takes precedence over extensions when both present. */
  languageIds?: string[]
  rootMarkers?: string[]
  serverLanguageIds?: Record<string, string>
  initializationOptions?: unknown
  env?: Record<string, string>
  initializeTimeoutMs?: number
  requestTimeoutMs?: number
  enabled?: boolean
  /** Extra directories to search for the command (e.g. `~/.cargo/bin`). */
  searchDirs?: string[]
}

// ---------------------------------------------------------------------------
// Extension → language id mapping
// ---------------------------------------------------------------------------
// Kept small and deliberate: these are the extensions a user is most likely to
// write in `lsp.json`. Unknown extensions pass through as-is (the user knows
// the language id they mean; the server registry already treats an unrecognised
// id as "no server for this file" rather than a crash).

const EXTENSION_TO_LANGUAGE: Record<string, LspLanguageId> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'jsx',
  '.json': 'json',
  '.css': 'css',
  '.scss': 'scss',
  '.sass': 'sass',
  '.html': 'html',
  '.htm': 'html',
  '.md': 'markdown',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.py': 'python',
  '.pyi': 'python',
  '.rs': 'rust',
  '.vue': 'vue',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.fish': 'shell',
  '.go': 'go',
  '.rb': 'ruby',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.cc': 'cpp',
  '.hpp': 'cpp',
  '.hxx': 'cpp',
  '.cs': 'csharp',
  '.lua': 'lua',
  '.zig': 'zig',
  '.ex': 'elixir',
  '.exs': 'elixir',
  '.erl': 'erlang',
  '.hrl': 'erlang',
  '.hs': 'haskell',
  '.lhs': 'haskell',
  '.ml': 'ocaml',
  '.mli': 'ocaml',
  '.swift': 'swift',
  '.dart': 'dart',
  '.r': 'r',
  '.R': 'r',
  '.scala': 'scala',
  '.clj': 'clojure',
  '.cljs': 'clojure',
  '.cljc': 'clojure',
  '.svelte': 'svelte',
  '.astro': 'astro',
  '.toml': 'toml',
  '.php': 'php',
  '.nim': 'nim'
}

/** Desugar `.go` → `go`. Unknown extensions pass through without the dot. */
export function extensionToLanguageId(ext: string): LspLanguageId {
  const normalised = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`
  return EXTENSION_TO_LANGUAGE[normalised] ?? normalised.slice(1)
}

/** Desugar an extensions array into deduplicated language ids. */
export function extensionsToLanguageIds(extensions: string[]): LspLanguageId[] {
  const ids = new Set<LspLanguageId>()
  for (const ext of extensions) ids.add(extensionToLanguageId(ext))
  return [...ids]
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface UserServerError {
  index: number
  id?: string
  message: string
  /** Which lsp.json produced this error — set by `loadUserServers`. */
  scope?: 'global' | 'project'
  /** Absolute path of the lsp.json that produced this error. */
  path?: string
}

export type UserServerScope = 'global' | 'project'

export interface LoadResult {
  configs: LanguageServerConfig[]
  errors: UserServerError[]
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

/**
 * Validate the optional `transport` field. Returns whether it parsed as a `tcp`
 * config — the caller uses that to relax the `command` requirement, since a tcp
 * server is connected to, not spawned.
 */
function validateTransport(raw: unknown, errors: string[]): { isTcp: boolean } {
  if (raw === undefined) return { isTcp: false }
  if (!isObject(raw)) {
    errors.push('"transport" must be an object')
    return { isTcp: false }
  }
  if (raw.kind === 'stdio') return { isTcp: false }
  if (raw.kind === 'tcp') {
    if (typeof raw.port !== 'number' || !Number.isInteger(raw.port) || raw.port <= 0) {
      errors.push('"transport.port" must be a positive integer')
    }
    if (raw.host !== undefined && typeof raw.host !== 'string') {
      errors.push('"transport.host" must be a string')
    }
    return { isTcp: true }
  }
  errors.push('"transport.kind" must be "stdio" or "tcp"')
  return { isTcp: false }
}

export function validateEntry(raw: unknown): { entry?: UserServerEntry; errors: string[] } {
  if (!isObject(raw)) {
    return { errors: ['must be an object'] }
  }

  const errors: string[] = []

  if (typeof raw.id !== 'string' || raw.id.trim() === '') {
    errors.push('"id" must be a non-empty string')
  }

  const { isTcp } = validateTransport(raw.transport, errors)

  // A tcp server is connected to, not spawned, so `command` is optional and
  // ignored for it; a stdio server still needs one.
  if (!isTcp && (typeof raw.command !== 'string' || raw.command.trim() === '')) {
    errors.push('"command" must be a non-empty string')
  }

  if (raw.args !== undefined && !isStringArray(raw.args)) {
    errors.push('"args" must be an array of strings')
  }
  if (raw.extensions !== undefined && !isStringArray(raw.extensions)) {
    errors.push('"extensions" must be an array of strings')
  }
  if (raw.languageIds !== undefined && !isStringArray(raw.languageIds)) {
    errors.push('"languageIds" must be an array of strings')
  }
  if (raw.rootMarkers !== undefined && !isStringArray(raw.rootMarkers)) {
    errors.push('"rootMarkers" must be an array of strings')
  }
  if (raw.searchDirs !== undefined && !isStringArray(raw.searchDirs)) {
    errors.push('"searchDirs" must be an array of strings')
  }
  if (raw.serverLanguageIds !== undefined) {
    if (
      !isObject(raw.serverLanguageIds) ||
      !Object.values(raw.serverLanguageIds).every((v) => typeof v === 'string')
    ) {
      errors.push('"serverLanguageIds" must be a Record<string, string>')
    }
  }
  if (raw.env !== undefined) {
    if (!isObject(raw.env) || !Object.values(raw.env).every((v) => typeof v === 'string')) {
      errors.push('"env" must be a Record<string, string>')
    }
  }
  if (raw.initializeTimeoutMs !== undefined && typeof raw.initializeTimeoutMs !== 'number') {
    errors.push('"initializeTimeoutMs" must be a number')
  }
  if (raw.requestTimeoutMs !== undefined && typeof raw.requestTimeoutMs !== 'number') {
    errors.push('"requestTimeoutMs" must be a number')
  }
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    errors.push('"enabled" must be a boolean')
  }

  if (!raw.extensions && !raw.languageIds) {
    errors.push('at least one of "extensions" or "languageIds" is required')
  }

  if (errors.length > 0) return { errors }

  return { entry: raw as unknown as UserServerEntry, errors: [] }
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

function expandHome(p: string): string {
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2))
  return p
}

function resolveSearchDirs(dirs: string[] | undefined): string[] {
  if (!dirs) return []
  return dirs.map(expandHome)
}

function entryToConfig(
  entry: UserServerEntry,
  scope?: UserServerScope,
  configPath?: string
): LanguageServerConfig {
  const languageIds: LspLanguageId[] = entry.languageIds
    ? [...entry.languageIds]
    : extensionsToLanguageIds(entry.extensions!)

  const isTcp = entry.transport?.kind === 'tcp'
  const searchDirs = resolveSearchDirs(entry.searchDirs)
  // A tcp server has no local binary to find: skip resolution entirely, so a
  // missing `command` never becomes an `unavailableReason` that would stop us
  // from ever connecting to a server that is perfectly reachable.
  const resolved = isTcp ? entry.command : findExecutable(entry.command ?? '', searchDirs)

  return {
    id: entry.id,
    source: 'user',
    ...(scope && { configScope: scope }),
    ...(configPath && { configPath }),
    ...(entry.transport && { transport: entry.transport }),
    command: resolved ?? entry.command ?? '',
    args: entry.args ?? [],
    languageIds,
    rootMarkers: entry.rootMarkers ?? ['.git'],
    ...(entry.serverLanguageIds && { serverLanguageIds: entry.serverLanguageIds }),
    ...(entry.initializationOptions !== undefined && {
      initializationOptions: entry.initializationOptions
    }),
    ...(entry.env && { env: entry.env }),
    ...(entry.initializeTimeoutMs !== undefined && {
      initializeTimeoutMs: entry.initializeTimeoutMs
    }),
    ...(entry.requestTimeoutMs !== undefined && {
      requestTimeoutMs: entry.requestTimeoutMs
    }),
    // Only a stdio server can be "not installed"; a tcp one reports its
    // reachability at runtime through the `waiting` state instead.
    unavailableReason:
      isTcp || resolved
        ? undefined
        : `${entry.command} was not found on PATH${searchDirs.length ? ` or in ${searchDirs.join(', ')}` : ''}`
  }
}

/**
 * Parse an lsp.json file. Returns configs + any validation errors.
 * A malformed file produces an empty configs array with a parse error —
 * never throws.
 */
export function loadLspJson(filePath: string, scope?: UserServerScope): LoadResult {
  const tag = (err: UserServerError): UserServerError => ({
    ...err,
    ...(scope && { scope }),
    path: filePath
  })

  if (!fs.existsSync(filePath)) return { configs: [], errors: [] }

  let raw: unknown
  try {
    const text = fs.readFileSync(filePath, 'utf-8')
    raw = JSON.parse(text)
  } catch (err) {
    // surfaced: returned in `errors` for the caller to report
    return {
      configs: [],
      errors: [
        tag({
          index: -1,
          message: `failed to parse ${filePath}: ${err instanceof Error ? err.message : String(err)}`
        })
      ]
    }
  }

  if (!Array.isArray(raw)) {
    return {
      configs: [],
      errors: [tag({ index: -1, message: `${filePath}: expected a JSON array of server entries` })]
    }
  }

  const configs: LanguageServerConfig[] = []
  const errors: UserServerError[] = []

  for (let i = 0; i < raw.length; i++) {
    const result = validateEntry(raw[i])
    if (result.errors.length > 0) {
      const id = isObject(raw[i]) ? String(raw[i].id ?? '') : undefined
      for (const msg of result.errors) {
        errors.push(tag({ index: i, id, message: `entry ${i}: ${msg}` }))
      }
      continue
    }

    const entry = result.entry!
    if (entry.enabled === false) continue

    configs.push(entryToConfig(entry, scope, filePath))
  }

  return { configs, errors }
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export function globalLspJsonPath(): string {
  return path.join(os.homedir(), '.config', 'kleron', 'lsp.json')
}

export function projectLspJsonPath(projectRoot: string): string {
  return path.join(projectRoot, '.kleron', 'lsp.json')
}

// ---------------------------------------------------------------------------
// Public API — the function serverRegistry.ts calls
// ---------------------------------------------------------------------------

let _projectRoot: string | null = null

export function setUserServersProjectRoot(root: string | null): void {
  _projectRoot = root
}

/**
 * Load and merge the global and project lsp.json files.
 * Global errors are logged but do not prevent project configs from loading.
 */
export function loadUserServers(): { configs: LanguageServerConfig[]; errors: UserServerError[] } {
  const globalPath = globalLspJsonPath()
  const global = loadLspJson(globalPath, 'global')

  if (!_projectRoot) return global

  const projectPath = projectLspJsonPath(_projectRoot)
  const project = loadLspJson(projectPath, 'project')

  return {
    configs: [...global.configs, ...project.configs],
    errors: [
      ...global.errors.map((e) => ({ ...e, message: `[global] ${e.message}` })),
      ...project.errors.map((e) => ({ ...e, message: `[project] ${e.message}` }))
    ]
  }
}

/** The current project root the loader is scoped to, if any. */
export function getUserServersProjectRoot(): string | null {
  return _projectRoot
}

// ---------------------------------------------------------------------------
// Writing — the "Add server" flow
// ---------------------------------------------------------------------------

/**
 * Validate `raw` against the same schema the loader uses, then append it to the
 * global `lsp.json` (`~/.config/kleron/lsp.json`). Round-tripping through
 * `validateEntry` is the point: the dialog cannot write a file the loader would
 * reject.
 *
 * Refuses to touch a global file that does not already parse as a JSON array —
 * clobbering a user's hand-edited config to append one row would be worse than
 * failing — and rejects a duplicate id rather than silently shadowing an entry.
 */
export function appendGlobalUserServer(
  raw: unknown
): { ok: true } | { ok: false; errors: string[] } {
  const { errors } = validateEntry(raw)
  if (errors.length > 0) return { ok: false, errors }
  const entry = raw as UserServerEntry

  const filePath = globalLspJsonPath()

  let existing: UserServerEntry[] = []
  if (fs.existsSync(filePath)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
    } catch (err) {
      // surfaced: returned as ok:false with the parse error
      return {
        ok: false,
        errors: [
          `${filePath} is not valid JSON (${err instanceof Error ? err.message : String(err)}); fix it before adding a server`
        ]
      }
    }
    if (!Array.isArray(parsed)) {
      return { ok: false, errors: [`${filePath}: expected a JSON array of server entries`] }
    }
    existing = parsed as UserServerEntry[]
    if (existing.some((e) => isObject(e) && e.id === entry.id)) {
      return { ok: false, errors: [`a server with id "${entry.id}" already exists in ${filePath}`] }
    }
  }

  const next = [...existing, entry]
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf-8')
  } catch (err) {
    // surfaced: returned as ok:false with the error text
    return {
      ok: false,
      errors: [`failed to write ${filePath}: ${err instanceof Error ? err.message : String(err)}`]
    }
  }

  return { ok: true }
}
