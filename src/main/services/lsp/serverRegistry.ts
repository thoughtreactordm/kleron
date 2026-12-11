// =============================================================================
// Language server registry — what to spawn, and where
// =============================================================================
// A config is a declaration, not a process: it says which binary serves which
// languages, what marks the workspace root for it, and what to hand it at
// `initialize`. `LanguageServerManager` turns one into a running session.
//
// The registry is composed from three sources — `builtins ++ catalog ++ user`
// (`composeLanguageServers`) — so a bundled server, a detected one and a
// user-declared one all land in the same shape. `builtinLanguageServers` below
// is only the first layer; the others are seams (`catalogLanguageServers`,
// `userLanguageServers`) that WS15-13/14 fill.
//
// The three builtin servers (WS15-8):
//
//   - **typescript-language-server** for `.ts` / `.tsx` / `.js` / `.jsx`, and —
//     with `@vue/typescript-plugin` loaded — the TypeScript half of `.vue`.
//   - **@vue/language-server** (Volar) for `.vue`.
//   - **rust-analyzer** for `.rs`, in place of the bespoke `RustLanguageService`
//     this retired.
//
// Two shapes here are load-bearing and were not in the WS15-6 skeleton:
//
//   - **A language may resolve to more than one server.** Volar 3 has no
//     standalone mode: its language service asks tsserver for project info on
//     the first request and blocks until something answers, so a `.vue` file is
//     open against Volar *and* typescript-language-server at once. See
//     `docs/lsp-hybrid-mode` in the manager for how the two are wired together.
//   - **`args` and `initializationOptions` may be functions of the workspace
//     root.** Both TypeScript servers have to be pointed at a TypeScript
//     install, and "the project's own, falling back to the one we ship" is a
//     per-root answer that a static config cannot express.
//
// Node only (`fs`, `path`) so it stays unit-testable — see
// [[vitest-no-electron-stub]].
// =============================================================================

import fs from 'fs'
import path from 'path'
import type { LspLanguageId } from '@shared/lsp'
import {
  findExecutable,
  findTypescriptLib,
  nodeRuntime,
  resolvePackageDir,
  resolvePackageFile,
  rustAnalyzerSearchDirs
} from './serverPaths'
import { catalogLanguageServers } from './catalog'
import { loadUserServers } from './userServers'
import type { LspTransportConfig } from './transport'

/** Registry ids, exported because the manager routes between them by name. */
export const TYPESCRIPT_SERVER_ID = 'typescript'
export const VUE_SERVER_ID = 'vue'
export const RUST_SERVER_ID = 'rust-analyzer'

/**
 * Where a config entered the registry from. `builtin` is what Kleron ships,
 * `catalog` is a known server detected on the machine (WS15-14), `user` is one
 * the user declared themselves (WS15-13). The settings UI reads this to say how
 * a server got here and what may be edited; `mergeRegistries` lets a later
 * source override an earlier one by id, so this also records who won.
 */
export type LspServerSource = 'builtin' | 'catalog' | 'user'

/** A value that may be computed from the workspace root a session is scoped to. */
export type PerRoot<T> = T | ((root: string) => T)

export interface LanguageServerConfig {
  /** Stable id, surfaced in status payloads and logs. */
  id: string
  /**
   * Human name for status surfaces, when the id is not one ("Godot" for
   * `godot`, "Vue (Volar)" for `vue`). Ids are spelled for machines; this is
   * what the editor badge says. Falls back to the id.
   */
  displayName?: string
  /**
   * For a `tcp` config, what to call the thing on the other end in the
   * `waiting` message — "the Godot editor", not "127.0.0.1:6005". A closed port
   * is only alarming when the user cannot tell what is supposed to be holding
   * it open. Falls back to the address alone.
   */
  peerLabel?: string
  /**
   * One line of guidance for this server's row in the settings table — how to
   * change a port, which editor has to be running. Not an error and not an
   * install hint; both of those have their own fields.
   */
  notes?: string
  /** Origin of this config. Defaults to `builtin` when a source omits it. */
  source?: LspServerSource
  /**
   * How this server is reached. Absent (or `{ kind: 'stdio' }`) means Kleron
   * spawns `command` and owns the process; `{ kind: 'tcp', … }` means it is
   * already running and Kleron only connects to it — a lifecycle where we send
   * `processId: null`, reconnect instead of restart, and never kill the peer.
   */
  transport?: LspTransportConfig
  /** Executable name or absolute path; resolved through `PATH` when bare. */
  command: string
  args: PerRoot<string[]>
  /** Language ids this server answers for. */
  languageIds: LspLanguageId[]
  /**
   * CodeMirror language id → the id this server expects in `didOpen`, for the
   * ones that differ. `tsx` is Kleron's name for what LSP calls
   * `typescriptreact`, and typescript-language-server gates on its own spelling.
   */
  serverLanguageIds?: Record<string, string>
  /**
   * Filenames or directory names whose nearest ancestor is the workspace root
   * (`Cargo.toml`, `tsconfig.json`, `package.json`, `.git`). Searched in order,
   * nearest first; the project root is the fallback.
   */
  rootMarkers: string[]
  /**
   * Optional workspace gate checked before acquiring a session (or announcing a
   * missing binary) for a file. Returning `false` hides this server for that
   * workspace — used for framework-scoped servers that share a broad language
   * id (`ngserver` on `typescript`/`html`, `tailwindcss-language-server` on web
   * languages) so they stay silent in unrelated projects.
   */
  appliesToRoot?: (root: string) => boolean
  /**
   * Companion server: when missing (`unavailableReason` set), do not announce a
   * `failed` editor status on open files (which would override a healthy
   * primary server). Still surfaces as `not-installed` in Settings with its
   * install hint.
   */
  optional?: boolean
  /** Server-specific `initializationOptions` blob. */
  initializationOptions?: PerRoot<unknown>
  /** Extra environment for the child process. */
  env?: Record<string, string>
  /**
   * Seconds to wait for `initialize` before declaring the server failed.
   * rust-analyzer indexing a cold workspace can take a while, hence the
   * generous default.
   */
  initializeTimeoutMs?: number
  /**
   * Per-request timeout. The TypeScript pair needs more than the default: a
   * request against a `.vue` file can bounce Volar → Kleron → tsserver before it
   * is answered, and the first one in a cold repository pays for project load.
   */
  requestTimeoutMs?: number
  /**
   * Fixed delay between reconnect attempts for a `tcp` transport — no
   * exponential backoff and no attempt cap, because a closed port is a peer that
   * is not up *yet*, not a binary that is broken. Ignored for `stdio` (a crash
   * there uses the `restartDelay` backoff instead). Defaults to 3s.
   */
  reconnectIntervalMs?: number
  /**
   * Why this server cannot run, when it cannot. A config with a reason is still
   * registered — that is what lets the editor say "rust-analyzer is not
   * installed" for a `.rs` file instead of silently offering nothing.
   */
  unavailableReason?: string
  /**
   * Canonical command to install this server, shown as *copyable* text next to
   * an `unavailableReason` (`go install …@latest`, `npm i -g intelephense`). A
   * hint only — Kleron never runs it. Set on builtin/catalog servers a user can
   * plausibly install; absent on `user` servers, whose command the user chose.
   */
  installHint?: string
  /**
   * For a `user` config, which `lsp.json` it was read from — `global`
   * (`~/.config/kleron/lsp.json`) or `project` (`.kleron/lsp.json`). Lets the
   * settings UI say where a server came from and which file to open to edit it.
   */
  configScope?: 'global' | 'project'
  /** Absolute path of the `lsp.json` a `user` config was read from. */
  configPath?: string
}

// ---------------------------------------------------------------------------
// Reading a config
// ---------------------------------------------------------------------------

function forRoot<T>(value: PerRoot<T>, root: string): T {
  return typeof value === 'function' ? (value as (root: string) => T)(root) : value
}

export function resolveArgs(config: LanguageServerConfig, root: string): string[] {
  return forRoot(config.args, root)
}

export function resolveInitializationOptions(config: LanguageServerConfig, root: string): unknown {
  return config.initializationOptions === undefined
    ? undefined
    : forRoot(config.initializationOptions, root)
}

/** What this server should be told a document's language is. */
export function serverLanguageId(config: LanguageServerConfig, languageId: string): string {
  return config.serverLanguageIds?.[languageId] ?? languageId
}

/**
 * Every config that serves `languageId`, in registry order.
 *
 * Order is the client's preference order: the first server to answer a hover
 * wins, so Volar — which understands the whole SFC — is declared ahead of
 * typescript-language-server for `.vue`.
 */
export function configsForLanguage(
  languageId: LspLanguageId,
  registry: readonly LanguageServerConfig[] = defaultLanguageServers()
): LanguageServerConfig[] {
  return registry.filter((config) => config.languageIds.includes(languageId))
}

/** Nearest ancestor directory of `startDir` containing `marker`, or null. */
export function findNearestMarker(startDir: string, marker: string): string | null {
  let current = path.resolve(startDir)
  for (;;) {
    if (fs.existsSync(path.join(current, marker))) return current
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/**
 * Workspace root for `filePath` under `config`.
 *
 * Markers are tried in declaration order and the *first one that matches
 * anywhere* wins, rather than the shallowest match across all markers — a Rust
 * crate inside a JS monorepo should root at its `Cargo.toml`, not at the
 * repository's `package.json`, and the config author expresses that by ordering
 * its markers.
 *
 * Falls back to `projectRoot`, then to the file's own directory, so a scratch
 * file opened outside any project still gets a coherent (if narrow) root.
 */
export function resolveWorkspaceRoot(
  filePath: string,
  config: LanguageServerConfig,
  projectRoot: string | null
): string {
  const resolved = path.resolve(filePath)
  const startDir =
    fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()
      ? resolved
      : path.dirname(resolved)

  for (const marker of config.rootMarkers) {
    const found = findNearestMarker(startDir, marker)
    if (found) return found
  }

  return projectRoot ? path.resolve(projectRoot) : startDir
}

/** Session key — one server instance per config *and* workspace root. */
export function sessionKey(configId: string, root: string): string {
  return `${configId} ${root}`
}

// ---------------------------------------------------------------------------
// Building the registry
// ---------------------------------------------------------------------------

/**
 * `tsconfig.json` before `package.json` so a monorepo package gets its own
 * server (and its own `compilerOptions`) rather than one shared at the repo
 * root. Volar uses the identical list on purpose: the two sessions must land on
 * the *same* root or the manager cannot pair them up for hybrid mode.
 */
const TS_ROOT_MARKERS = ['tsconfig.json', 'jsconfig.json', 'package.json', '.git']

export interface RegistryOptions {
  /** Directory to resolve Kleron's own `node_modules` from. */
  appDir: string
  /** Home directory, for the rust-analyzer search. */
  home?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  execPath?: string
}

/**
 * The servers Kleron ships and knows how to spawn itself — the `builtin` layer
 * of the composed registry (`builtins ++ catalog ++ user`, see
 * `composeLanguageServers`).
 *
 * Anything that cannot be found becomes a config carrying an
 * `unavailableReason` rather than a missing entry, so the language still
 * resolves to *something* the editor can report. The one exception is a server
 * whose own package is absent — that is a broken install, not a user-facing
 * state, and there is nothing useful to say about a `.vue` file when the Vue
 * server was never shipped.
 */
export function builtinLanguageServers(options: RegistryOptions): LanguageServerConfig[] {
  const { appDir, home, env, platform, execPath } = options
  const node = nodeRuntime(execPath)
  const servers: LanguageServerConfig[] = []

  const bundledTsLib = findTypescriptLib(appDir)
  const tsServerEntry = resolvePackageFile('typescript-language-server', 'lib/cli.mjs', appDir)
  const vueServerEntry = resolvePackageFile(
    '@vue/language-server',
    'bin/vue-language-server.js',
    appDir
  )
  const vuePluginDir = resolvePackageDir('@vue/typescript-plugin', appDir)

  // ── Volar ───────────────────────────────────────────────────────────────
  // Declared first so `configsForLanguage('vue')` prefers it over tsserver.
  if (vueServerEntry) {
    servers.push({
      id: VUE_SERVER_ID,
      source: 'builtin',
      command: node.command,
      // `--tsdk` is the only channel Volar's entry point reads TypeScript from;
      // without it the server falls back to whichever copy sits next to its own
      // package, which is Kleron's and not the project's.
      args: (root) => {
        const tsdk = findTypescriptLib(root) ?? bundledTsLib
        return [vueServerEntry, '--stdio', ...(tsdk ? [`--tsdk=${tsdk}`] : [])]
      },
      languageIds: ['vue'],
      rootMarkers: TS_ROOT_MARKERS,
      initializationOptions: (root: string) => ({
        typescript: { tsdk: findTypescriptLib(root) ?? bundledTsLib ?? '' }
      }),
      env: node.env,
      requestTimeoutMs: 20_000
    })
  }

  // ── typescript-language-server ──────────────────────────────────────────
  if (tsServerEntry) {
    servers.push({
      id: TYPESCRIPT_SERVER_ID,
      source: 'builtin',
      command: node.command,
      args: [tsServerEntry, '--stdio'],
      // `vue` is in the list only when the plugin that makes tsserver able to
      // read an SFC is actually present — the server rejects a document whose
      // language id no loaded plugin claims.
      languageIds: vuePluginDir
        ? ['typescript', 'tsx', 'javascript', 'jsx', 'vue']
        : ['typescript', 'tsx', 'javascript', 'jsx'],
      serverLanguageIds: { tsx: 'typescriptreact', jsx: 'javascriptreact' },
      rootMarkers: TS_ROOT_MARKERS,
      initializationOptions: (root: string) => {
        const workspaceTsLib = findTypescriptLib(root)
        return {
          hostInfo: 'kleron',
          plugins: vuePluginDir
            ? [
                {
                  name: '@vue/typescript-plugin',
                  location: vuePluginDir,
                  languages: ['vue'],
                  enableForWorkspaceTypeScriptVersions: true
                }
              ]
            : [],
          // Left unset when the project has its own TypeScript: the server
          // already prefers a workspace install, and naming a path here would
          // override it with ours — the opposite of what the project wants.
          ...(workspaceTsLib || !bundledTsLib
            ? {}
            : { tsserver: { path: path.join(bundledTsLib, 'tsserver.js') } }),
          preferences: {
            includeCompletionsForModuleExports: true,
            includeCompletionsForImportStatements: true,
            includeCompletionsWithSnippetText: true,
            includeCompletionsWithInsertText: true,
            importModuleSpecifierPreference: 'shortest'
          }
        }
      },
      env: node.env,
      requestTimeoutMs: 20_000
    })
  }

  // ── rust-analyzer ───────────────────────────────────────────────────────
  const rustAnalyzer = findExecutable('rust-analyzer', rustAnalyzerSearchDirs(home), env, platform)
  servers.push({
    id: RUST_SERVER_ID,
    source: 'builtin',
    command: rustAnalyzer ?? 'rust-analyzer',
    args: [],
    languageIds: ['rust'],
    rootMarkers: ['Cargo.toml', '.git'],
    initializationOptions: { checkOnSave: true },
    // A cold `cargo metadata` on a large workspace routinely outruns the 30s
    // default, and a server declared failed at that point never comes back.
    initializeTimeoutMs: 120_000,
    unavailableReason: rustAnalyzer
      ? undefined
      : 'rust-analyzer was not found on PATH, in ~/.cargo/bin or in a rustup toolchain',
    installHint: 'rustup component add rust-analyzer'
  })

  return servers
}

// ---------------------------------------------------------------------------
// Composing sources
// ---------------------------------------------------------------------------

// `catalogLanguageServers` — the `catalog` layer — imported from `./catalog`.
// See that module for the entries and search dirs.

/**
 * Servers the user declared themselves (`lsp.json`) — the `user` layer.
 * Reads from `~/.config/kleron/lsp.json` (global) and `.kleron/lsp.json`
 * (project), merged so project overrides global by id.
 */
export function userLanguageServers(): LanguageServerConfig[] {
  const { configs, errors } = loadUserServers()
  for (const err of errors) {
    console.warn(`[lsp] user server config: ${err.message}`)
  }
  return configs
}

/**
 * Fold registry sources into one, later sources overriding earlier ones by id.
 *
 * Order in the result is *first-declaration* order, not last: `configsForLanguage`
 * reads it as preference order (Volar before tsserver for `.vue`), and a `user`
 * override of `typescript` must keep tsserver behind Volar rather than jump the
 * queue for being declared later. So an id holds the slot its first appearance
 * won and only its contents are replaced.
 */
export function mergeRegistries(
  ...sources: readonly (readonly LanguageServerConfig[])[]
): LanguageServerConfig[] {
  const order: string[] = []
  const byId = new Map<string, LanguageServerConfig>()
  for (const source of sources) {
    for (const config of source) {
      if (!byId.has(config.id)) order.push(config.id)
      byId.set(config.id, config)
    }
  }
  return order.map((id) => byId.get(id) as LanguageServerConfig)
}

/**
 * The registry minus the servers the user switched off (`editor.lsp.disabled`).
 *
 * A disabled server is *removed*, not marked: `configsForLanguage` then resolves
 * as if it were never configured, so no session is spawned and the language
 * falls back to whatever else serves it (or to none). Pure so the manager can
 * re-derive it whenever the setting changes — see [[vitest-no-electron-stub]].
 */
export function filterDisabledServers(
  registry: readonly LanguageServerConfig[],
  disabledIds: readonly string[]
): LanguageServerConfig[] {
  if (disabledIds.length === 0) return [...registry]
  const off = new Set(disabledIds)
  return registry.filter((config) => !off.has(config.id))
}

/** `builtins ++ catalog ++ user`, merged by id — the full registry for `options`. */
export function composeLanguageServers(options: RegistryOptions): LanguageServerConfig[] {
  return mergeRegistries(
    builtinLanguageServers(options),
    catalogLanguageServers(options),
    userLanguageServers()
  )
}

// ---------------------------------------------------------------------------
// The running app's registry
// ---------------------------------------------------------------------------

/**
 * Kleron's own registry, composed once on first use.
 *
 * Lazy because building it touches the filesystem, and deferred to the running
 * app because `__dirname` is where Kleron's `node_modules` is found from — under
 * Vitest there is no `__dirname`, and the specs inject their own registry
 * rather than relying on whatever this would produce.
 */
let cached: LanguageServerConfig[] | null = null

/**
 * The `builtin` and `catalog` layers, kept between recomposes.
 *
 * Both are found by probing `PATH`, and a server that is not installed costs
 * one `stat` per PATH directory per PATHEXT extension: about a thousand on a
 * typical Windows machine, per server, all synchronous on the main process.
 * Neither layer depends on the open project, so a recompose for a space switch
 * reuses the last scan and only re-reads the `user` layer. A changed `PATH`
 * re-scans by itself; a tool installed under an unchanged `PATH` needs
 * `rescan`.
 */
let detected: { key: string; servers: LanguageServerConfig[] } | null = null

function appRegistryOptions(): RegistryOptions {
  return { appDir: typeof __dirname === 'string' ? __dirname : process.cwd() }
}

function composeAppRegistry(rescan: boolean): LanguageServerConfig[] {
  const key = `${process.env.PATH ?? ''}\n${process.env.PATHEXT ?? ''}`
  if (rescan || detected?.key !== key) {
    const options = appRegistryOptions()
    detected = {
      key,
      servers: mergeRegistries(builtinLanguageServers(options), catalogLanguageServers(options))
    }
  }
  return mergeRegistries(detected.servers, userLanguageServers())
}

export function defaultLanguageServers(): readonly LanguageServerConfig[] {
  if (!cached) cached = composeAppRegistry(false)
  return cached
}

/**
 * Recompose the registry from its sources and return it.
 *
 * The seam every runtime source change comes through: a catalog re-scan or an
 * edited `lsp.json` recomposes here, and the manager reads the fresh set on its
 * next `configsForLanguage`. Toggling `editor.lsp.disabled` does *not* need this
 * — that is a filter over the composed set, applied per-read by the manager.
 *
 * `rescan` also probes `PATH` again for the builtin and catalog servers; without
 * it only the `user` layer is re-read (see `detected`).
 */
export function rebuildLanguageServers(
  options: { rescan?: boolean } = {}
): readonly LanguageServerConfig[] {
  cached = composeAppRegistry(options.rescan === true)
  return cached
}

/** Drop the memoised registry and the kept scan. Test-only. */
export function _resetLanguageServers(): void {
  cached = null
  detected = null
}
