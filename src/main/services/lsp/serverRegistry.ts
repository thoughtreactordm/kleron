// A config says what to spawn and where: which binary serves which languages, what marks the
// workspace root, and what to pass at `initialize`. A language may resolve to several servers,
// since Volar and tsserver run together for `.vue`. `args` and `initializationOptions` may be
// functions of the workspace root.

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
 * Where a config came from: `builtin` ships with Kleron, `catalog` is a server detected on the
 * machine, `user` is one the user declared in `lsp.json`. The settings UI reads this, and
 * `mergeRegistries` lets a later source override an earlier one by id, so this also records who
 * won.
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
   * For a `tcp` config, names the peer in the `waiting` message, such as "the Godot editor" rather
   * than the address. A closed port alarms only when the user cannot tell what should be holding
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
   * How the server is reached. Absent or `{ kind: 'stdio' }` means Kleron spawns `command` and
   * owns the process. `{ kind: 'tcp' }` means it is already running: Kleron only connects, sends
   * `processId: null`, reconnects instead of restarting, and never kills the peer.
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
   * Returning `false` hides this server in that workspace. Used for framework servers that share a
   * broad language id, such as `ngserver` on `typescript` and `html`, so they stay silent in
   * unrelated projects.
   */
  appliesToRoot?: (root: string) => boolean
  /**
   * Companion server: when missing (`unavailableReason` set), do not announce a
   * `failed` editor status on open files (which would override a healthy
   * primary server). Still surfaces as `not-installed` in Settings with its
   * install hint.
   */
  optional?: boolean
  initializationOptions?: PerRoot<unknown>
  env?: Record<string, string>
  /**
   * Milliseconds to wait for `initialize` before declaring the server failed. rust-analyzer
   * indexing a cold workspace can take a while, hence the generous default.
   */
  initializeTimeoutMs?: number
  /**
   * Per-request timeout. The TypeScript pair needs more than the default: a request against a
   * `.vue` file can bounce Volar → Kleron → tsserver before it is answered, and the first request
   * in a cold repository pays for project load.
   */
  requestTimeoutMs?: number
  /**
   * Fixed delay between reconnect attempts for a `tcp` transport, with no backoff and no attempt
   * cap: a closed port is a peer not up yet, not a broken binary. Ignored for `stdio`, which uses
   * `restartDelay`. Defaults to 3s.
   */
  reconnectIntervalMs?: number
  /**
   * Why this server cannot run, when it cannot. A config with a reason is still
   * registered — that is what lets the editor say "rust-analyzer is not
   * installed" for a `.rs` file instead of silently offering nothing.
   */
  unavailableReason?: string
  /**
   * Command to install this server, shown as copyable text beside an `unavailableReason` (for
   * example `go install …@latest` or `npm i -g intelephense`). A hint only: Kleron never runs it.
   * Set on builtin and catalog servers; absent on `user` servers, whose command the user chose.
   */
  installHint?: string
  /**
   * For a `user` config, which `lsp.json` it was read from — `global`
   * (`~/.config/kleron/lsp.json`) or `project` (`.kleron/lsp.json`). Lets the
   * settings UI say where a server came from and which file to open to edit it.
   */
  configScope?: 'global' | 'project'
  configPath?: string
}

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

export function serverLanguageId(config: LanguageServerConfig, languageId: string): string {
  return config.serverLanguageIds?.[languageId] ?? languageId
}

/**
 * Every config that serves `languageId`, in registry order. Order is preference: the first server
 * to answer a hover wins, so Volar is declared ahead of typescript-language-server for `.vue`.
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
 * Markers are tried in declaration order; the first that matches anywhere wins, not the shallowest
 * across all markers. A Rust crate inside a JS monorepo roots at its `Cargo.toml` because the
 * config orders its markers that way. Falls back to `projectRoot`, then the file's directory.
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

/**
 * `tsconfig.json` comes before `package.json` so a monorepo package gets its own server and
 * `compilerOptions`. Volar uses the identical list on purpose: both sessions must land on the same
 * root or the manager cannot pair them for hybrid mode.
 */
const TS_ROOT_MARKERS = ['tsconfig.json', 'jsconfig.json', 'package.json', '.git']

export interface RegistryOptions {
  appDir: string
  /** Home directory, for the rust-analyzer search. */
  home?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  execPath?: string
}

/**
 * The `builtin` layer: servers Kleron ships and can spawn itself. A server that is not found
 * becomes a config with an `unavailableReason`, so its language still resolves to something the
 * editor can report. A server whose own package is absent is skipped: that is a broken install,
 * not a user-facing state.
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
 * Later sources override earlier ones by id. Order is first-declaration, not last:
 * `configsForLanguage` reads it as preference, so a `user` override of `typescript` keeps tsserver
 * behind Volar. An id keeps the slot of its first appearance and only its contents are replaced.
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
 * The registry minus servers the user switched off. A disabled server is removed, not marked, so
 * `configsForLanguage` resolves as if it were never configured: no session is spawned and the
 * language falls back to whatever else serves it. Pure, so the manager can re-derive it.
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

/**
 * Kleron's own registry, composed on first use. Lazy because building it touches the filesystem,
 * and `__dirname` locates Kleron's `node_modules`; under Vitest there is no `__dirname`, so the
 * specs inject their own registry.
 */
let cached: LanguageServerConfig[] | null = null

/**
 * The `builtin` and `catalog` layers, kept between recomposes: probing `PATH` costs one `stat` per
 * directory per PATHEXT extension, about a thousand on Windows, all synchronous on the main
 * process. A changed `PATH` re-scans; a tool installed under an unchanged `PATH` needs `rescan`.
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
 * Recomposes the registry from its sources. A catalog re-scan or edited `lsp.json` recomposes
 * here; toggling `editor.lsp.disabled` does not, since that is a per-read filter. `rescan` probes
 * `PATH` again; without it only the `user` layer is re-read.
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
