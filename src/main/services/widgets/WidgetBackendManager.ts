// =============================================================================
// WidgetBackendManager — companion process lifecycle & stdio JSON-RPC bridge.
// =============================================================================
// Spec: spec-widget-sdk-v3 §2 (D6, D7, D8), §3.2, §3.3, §4, §5, §8 (#1–#3).
//
// Manages optional local companion processes declared in `manifest.backend` by
// approved `apiVersion: 3` widgets (both global `~/.kleron/widgets/<id>/` and
// hash-pinned project-local `.kleron/widgets/<id>/`, plus dev-linked widgets).
//
// Security invariants:
//   - Honors `settingsService.get('widgets.allowBackends')` global kill switch
//     (toggling off immediately stops every running companion).
//   - Re-verifies `widgetRegistry.verify(id)` and `permissions['backend.process']`
//     before every spawn and every RPC call.
//   - Confines `backend.entry` via `resolveWidgetBackendEntry` (`confineRealPath`).
//   - Never inherits Kleron's `process.env` or secrets; passes only minimal safe
//     defaults plus user-approved `manifest.backend.env` allowlist variables.
//
// Transport (D8):
//   - Newline-delimited JSON-RPC 2.0 over stdin/stdout for UI ↔ companion calls
//     (`kleron.backend.call`) and server-initiated notifications (`onEvent`).
//   - Non-protocol stdout lines, stderr lines, and lifecycle events are captured
//     in `widgetDevLog.ts` tagged `source: 'backend'`.
// =============================================================================

import { spawn, type ChildProcess } from '../../platform/process'
import * as fs from 'fs'
import * as os from 'os'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { createRepeatCollapser, createReportBudget } from '../../../shared/diagnostics'
import { isWindows } from '../../../shared/platform'
import type { SpaceId } from '../../../shared/spaces'
import {
  widgetHasMcpBackend,
  widgetMcpAttribution,
  widgetMcpServerName,
  type WidgetBackendConfig,
  type WidgetBackendEvent,
  type WidgetBackendRuntime,
  type WidgetBackendStatus,
  type WidgetBackendStatusEvent,
  type WidgetMcpStatus,
  type WidgetMcpStatusEvent
} from '../../../shared/widgets'
import { resolveLoginShellPATH } from '../../platform/environment'
import { resolveSpawnTarget } from '../../platform/executable'
import { killProcessGroup } from '../../platform/processTree'
import { settingsService } from '../SettingsService'
import { broadcast } from '../windowBroadcast'
import { widgetRegistry } from './WidgetRegistryService'
import { recordWidgetBackendLog } from './widgetDevLog'
import { isValidWidgetId, resolveWidgetBackendEntry, widgetDataDir, widgetDir } from './widgetPaths'

export const DEFAULT_BACKEND_CALL_TIMEOUT_MS = 15_000
export const MAX_BACKEND_CALL_TIMEOUT_MS = 60_000
export const DEFAULT_BACKEND_STOP_GRACE_MS = 3_000
export const DEFAULT_BACKEND_BACKOFF_BASE_MS = 500
export const DEFAULT_BACKEND_BACKOFF_MAX_MS = 30_000
export const DEFAULT_BACKEND_MAX_RESTARTS = 5
export const DEFAULT_BACKEND_STABLE_UPTIME_MS = 30_000
const MAX_STDOUT_BUFFER_BYTES = 4 * 1024 * 1024

/** Keys Kleron owns in the companion environment; allowlists cannot override them. */
const RESERVED_ENV_KEYS = new Set([
  'KLERON_WIDGET_ID',
  'KLERON_WIDGET_DATA_DIR',
  'KLERON_BACKEND_MODE',
  'ELECTRON_RUN_AS_NODE'
])

/** Minimal Windows OS variables required for Node networking/temp/shell lookup. */
const WINDOWS_SAFE_ENV_KEYS = ['USERPROFILE', 'TEMP', 'TMP', 'SystemRoot', 'COMSPEC', 'PATHEXT']

export interface WidgetBackendManagerOptions {
  defaultCallTimeoutMs?: number
  maxCallTimeoutMs?: number
  stopGraceMs?: number
  backoffBaseMs?: number
  backoffMaxMs?: number
  maxRestarts?: number
  stableUptimeMs?: number
  sourceEnv?: () => NodeJS.ProcessEnv
  emitEvent?: (payload: WidgetBackendEvent) => void
  emitStatus?: (payload: WidgetBackendStatusEvent) => void
  emitMcpStatus?: (payload: WidgetMcpStatusEvent) => void
  resolveSystemNode?: (entryPath: string) => { command: string; args: string[]; path?: string }
}

/**
 * Derived stdio launch descriptor for an approved, enabled widget companion
 * declaring `backend.mcp` (WS55-7). Always confined inside the widget folder,
 * with sanitized env and space scoping for project-local widgets.
 */
export interface WidgetMcpLaunchSpec {
  widgetId: string
  widgetName: string
  /** Managed MCP server name exposed to agents (`widget-<id>`). */
  serverName: string
  /** Unambiguous attribution (`widget:<id>`). */
  attribution: string
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
  runtime: WidgetBackendRuntime
  /** Relative manifest entry path (`backend.mcp.entry` or `backend.entry`). */
  entry: string
  /** Real, symlink-confined entry script path on disk. */
  entryPath: string
  /** True when `backend.mcp.entry` is used; false when `backend.entry --mcp` is used. */
  dedicatedEntry: boolean
  /** Sorted environment variable names passed to the companion MCP process. */
  environmentNames: string[]
  /** Owning space for project-local widgets; undefined for global/dev widgets. */
  spaceId?: SpaceId
  /** Human-readable origin path for display in Settings (`~/.kleron/widgets/<id>`, etc.). */
  source: string
}

interface ManagedMcpBackend {
  widgetId: string
  spaceId?: SpaceId
  configSignature: string
  status: WidgetMcpStatus
  client: Client | null
  transport: StdioClientTransport | null
  connectPromise: Promise<Client> | null
  stopPromise: Promise<void> | null
  stopping: boolean
  stderrBuf: string
}

interface PendingRpc {
  method: string
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface ManagedBackend {
  widgetId: string
  spaceId?: SpaceId
  configSignature: string
  status: WidgetBackendStatus
  child: ChildProcess | null
  spawnPromise: Promise<void> | null
  stopPromise: Promise<void> | null
  stopping: boolean
  startedAt: number
  consecutiveCrashes: number
  restartTimer: ReturnType<typeof setTimeout> | null
  nextRpcId: number
  pending: Map<number, PendingRpc>
  stdoutBuf: string
  stderrBuf: string
}

export interface SanitizedBackendEnvInput {
  widgetId: string
  dataDir: string
  runtime: WidgetBackendRuntime
  /** Channel mode: `'rpc'` for widget UI JSON-RPC, `'mcp'` for stdio MCP server (D8). */
  mode?: 'rpc' | 'mcp'
  allowlist?: readonly string[]
  sourceEnv?: NodeJS.ProcessEnv
  loginPath?: string | null
  platformIsWindows?: boolean
}

/**
 * Build a clean environment for a companion backend process. Never inherits
 * Kleron's full `process.env` or host secrets; passes only minimal OS defaults,
 * Kleron widget metadata, and variables explicitly named in `manifest.backend.env`.
 */
export function buildSanitizedBackendEnv(input: SanitizedBackendEnvInput): Record<string, string> {
  const source = input.sourceEnv ?? process.env
  const win = input.platformIsWindows ?? isWindows()
  const env: Record<string, string> = {}

  const pathValue =
    input.runtime === 'system-node' && !win
      ? input.loginPath || source.PATH || '/usr/local/bin:/usr/bin:/bin'
      : source.PATH || (win ? '' : '/usr/local/bin:/usr/bin:/bin')
  if (pathValue) env.PATH = pathValue

  const home = source.HOME || (!win ? os.homedir() : '')
  if (home) env.HOME = home

  if (typeof source.USERPROFILE === 'string' && source.USERPROFILE) {
    env.USERPROFILE = source.USERPROFILE
  }

  const tmpdir = source.TMPDIR || os.tmpdir()
  if (tmpdir) env.TMPDIR = tmpdir

  if (win) {
    for (const key of WINDOWS_SAFE_ENV_KEYS) {
      const value = source[key]
      if (typeof value === 'string' && value) env[key] = value
    }
  }

  if (input.allowlist) {
    for (const key of input.allowlist) {
      if (RESERVED_ENV_KEYS.has(key)) continue
      const value = source[key]
      if (typeof value === 'string') env[key] = value
    }
  }

  // Kleron-owned variables always take precedence.
  env.KLERON_WIDGET_ID = input.widgetId
  env.KLERON_WIDGET_DATA_DIR = input.dataDir
  env.KLERON_BACKEND_MODE = input.mode ?? 'rpc'
  if (input.runtime === 'node') {
    env.ELECTRON_RUN_AS_NODE = '1'
  }

  return env
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isWidgetEnabled(widgetId: string): boolean {
  try {
    const enabledMap = settingsService.get('widgets.enabled')
    return !(isRecord(enabledMap) && enabledMap[widgetId] === false)
  } catch {
    // settings not readable yet (early boot or tests): default enabled
    return true
  }
}

function widgetWorkingDir(widgetId: string): string | null {
  const devLink = widgetRegistry.devLinkOf(widgetId)
  if (devLink) return devLink.dir
  const project = widgetRegistry.projectOf(widgetId)
  if (project) return project.dir
  try {
    return widgetDir(widgetId)
  } catch {
    // invalid widget id: no working directory
    return null
  }
}

function widgetMcpSourceLabel(widgetId: string): string {
  const devLink = widgetRegistry.devLinkOf(widgetId)
  if (devLink) return devLink.dir
  if (widgetRegistry.projectOf(widgetId)) {
    const folder = widgetId.replace(/--[0-9a-f]{8}$/, '')
    return `.kleron/widgets/${folder}`
  }
  return `~/.kleron/widgets/${widgetId}`
}

export class WidgetBackendManager {
  private readonly defaultCallTimeoutMs: number
  private readonly maxCallTimeoutMs: number
  private readonly stopGraceMs: number
  private readonly backoffBaseMs: number
  private readonly backoffMaxMs: number
  private readonly maxRestarts: number
  private readonly stableUptimeMs: number
  private readonly sourceEnv: () => NodeJS.ProcessEnv
  private readonly emitEventFn: (payload: WidgetBackendEvent) => void
  private readonly emitStatusFn: (payload: WidgetBackendStatusEvent) => void
  private readonly emitMcpStatusFn: (payload: WidgetMcpStatusEvent) => void
  private readonly resolveSystemNodeFn: (entryPath: string) => {
    command: string
    args: string[]
    path?: string
  }

  private readonly entries = new Map<string, ManagedBackend>()
  private readonly mcpEntries = new Map<string, ManagedMcpBackend>()
  private readonly revokedMcpWidgets = new Set<string>()
  private readonly eventListeners = new Set<(payload: WidgetBackendEvent) => void>()
  private readonly statusListeners = new Set<(payload: WidgetBackendStatusEvent) => void>()
  private readonly mcpStatusListeners = new Set<(payload: WidgetMcpStatusEvent) => void>()
  private readonly mcpRegistryListeners = new Set<() => void>()

  // Diagnostics rate controls per docs/DIAGNOSTICS.md.
  private readonly crashCollapser = createRepeatCollapser(60_000)
  private readonly warnBudget = createReportBudget(20, 60_000)

  private installed = false
  private disposers: Array<() => void> = []

  constructor(options: WidgetBackendManagerOptions = {}) {
    this.defaultCallTimeoutMs = options.defaultCallTimeoutMs ?? DEFAULT_BACKEND_CALL_TIMEOUT_MS
    this.maxCallTimeoutMs = options.maxCallTimeoutMs ?? MAX_BACKEND_CALL_TIMEOUT_MS
    this.stopGraceMs = options.stopGraceMs ?? DEFAULT_BACKEND_STOP_GRACE_MS
    this.backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKEND_BACKOFF_BASE_MS
    this.backoffMaxMs = options.backoffMaxMs ?? DEFAULT_BACKEND_BACKOFF_MAX_MS
    this.maxRestarts = options.maxRestarts ?? DEFAULT_BACKEND_MAX_RESTARTS
    this.stableUptimeMs = options.stableUptimeMs ?? DEFAULT_BACKEND_STABLE_UPTIME_MS
    this.sourceEnv = options.sourceEnv ?? (() => process.env)
    this.emitEventFn = options.emitEvent ?? ((p) => broadcast('widgets:backendEvent', p))
    this.emitStatusFn = options.emitStatus ?? ((p) => broadcast('widgets:backendStatus', p))
    this.emitMcpStatusFn = options.emitMcpStatus ?? ((p) => broadcast('widgets:mcpStatus', p))
    this.resolveSystemNodeFn =
      options.resolveSystemNode ??
      ((entryPath) => {
        const loginPath = isWindows() ? undefined : (resolveLoginShellPATH() ?? undefined)
        const target = resolveSpawnTarget('node', [entryPath])
        return { command: target.command, args: target.args, path: loginPath }
      })
  }

  /**
   * Wire lifecycle watchers once in Electron main: trust revocation, unload,
   * global kill switch (`widgets.allowBackends`), and per-widget enable/disable.
   */
  install(): void {
    if (this.installed) return
    this.installed = true

    this.disposers.push(
      widgetRegistry.addRevokedListener((id) => {
        void this.stop(id, 'revoked')
      })
    )
    this.disposers.push(
      widgetRegistry.addUnloadedListener((id) => {
        void this.stop(id, 'unloaded')
      })
    )

    if (typeof settingsService.onChange === 'function') {
      let lastAllowBackends = this.allowBackends()
      let lastDisabled = this.readDisabledSet()

      this.disposers.push(
        settingsService.onChange((next) => {
          const nextAllow = next['widgets.allowBackends'] === true
          if (nextAllow !== lastAllowBackends) {
            lastAllowBackends = nextAllow
            if (!nextAllow) {
              console.info('[widget-backend] global kill switch disabled; stopping all backends')
              void this.stopAll('kill-switch')
            } else {
              console.info('[widget-backend] global kill switch enabled; syncing backends')
              this.sync()
            }
          }

          const nextDisabled = new Set<string>()
          const map = next['widgets.enabled']
          if (isRecord(map)) {
            for (const [id, enabled] of Object.entries(map)) {
              if (enabled === false) nextDisabled.add(id)
            }
          }

          for (const id of nextDisabled) {
            if (!lastDisabled.has(id)) {
              void this.stop(id, 'disabled')
            }
          }
          if (nextAllow) {
            for (const id of lastDisabled) {
              if (!nextDisabled.has(id) && widgetRegistry.backendFor(id)) {
                this.notifyMcpRegistryChanged()
                void this.start(id).catch((err) => {
                  // surfaced via backend status and diagnostics
                  this.warnDiagnostic(
                    'failed to start backend on enable',
                    { widgetId: id, error: err instanceof Error ? err.message : String(err) },
                    `start:${id}`
                  )
                })
              }
            }
          }
          lastDisabled = nextDisabled
        })
      )
    }
  }

  /** Subscribe to companion JSON-RPC notification events (primarily for tests/observers). */
  onEvent(listener: (payload: WidgetBackendEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  /** Subscribe to companion lifecycle state changes (primarily for tests/observers). */
  onStatus(listener: (payload: WidgetBackendStatusEvent) => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  /** Subscribe to companion MCP server status changes (primarily for tests/observers). */
  onMcpStatus(listener: (payload: WidgetMcpStatusEvent) => void): () => void {
    this.mcpStatusListeners.add(listener)
    return () => this.mcpStatusListeners.delete(listener)
  }

  /** Subscribe to companion MCP registration additions/withdrawals. */
  onMcpRegistryChanged(listener: () => void): () => void {
    this.mcpRegistryListeners.add(listener)
    return () => this.mcpRegistryListeners.delete(listener)
  }

  private allowBackends(): boolean {
    try {
      return settingsService.get('widgets.allowBackends') === true
    } catch {
      // settings unreadable during early boot/tests: fail closed
      return false
    }
  }

  private readDisabledSet(): Set<string> {
    const out = new Set<string>()
    try {
      const map = settingsService.get('widgets.enabled')
      if (isRecord(map)) {
        for (const [id, enabled] of Object.entries(map)) {
          if (enabled === false) out.add(id)
        }
      }
    } catch {
      // settings unreadable yet: treat none as explicitly disabled
    }
    return out
  }

  /**
   * Reconcile running companions with the current `widgetRegistry` and settings.
   * Starts enabled widgets that declare a backend (unless already running or
   * crashed), restarts companions whose manifest backend config changed, and
   * stops companions for removed/disabled widgets.
   */
  sync(): void {
    if (!this.installed) return
    if (!this.allowBackends()) {
      void this.stopAll('kill-switch')
      return
    }

    const wanted = new Set<string>()
    for (const id of widgetRegistry.listIds()) {
      const backend = widgetRegistry.backendFor(id)
      if (!backend || !isWidgetEnabled(id)) continue
      wanted.add(id)

      const sig = this.configSignature(id, backend)
      const existing = this.entries.get(id)
      if (!existing) {
        void this.start(id).catch((err) => {
          // surfaced via backend status and diagnostics
          this.warnDiagnostic(
            'failed to auto-start backend',
            { widgetId: id, error: err instanceof Error ? err.message : String(err) },
            `autostart:${id}`
          )
        })
      } else if (existing.configSignature !== sig) {
        void this.restart(id).catch((err) => {
          // surfaced via backend status and diagnostics
          this.warnDiagnostic(
            'failed to restart backend after config change',
            { widgetId: id, error: err instanceof Error ? err.message : String(err) },
            `config-restart:${id}`
          )
        })
      } else if (existing.status.state === 'stopped' && !existing.restartTimer) {
        void this.start(id).catch((err) => {
          // surfaced via backend status and diagnostics
          this.warnDiagnostic(
            'failed to start stopped backend',
            { widgetId: id, error: err instanceof Error ? err.message : String(err) },
            `start:${id}`
          )
        })
      }
    }

    for (const id of [...this.entries.keys()]) {
      if (!wanted.has(id)) {
        void this.stop(id, 'unloaded')
      }
    }

    // Reconcile companion MCP entries: clear revoked markers for re-approved
    // widgets and stop any running MCP process whose widget was unloaded,
    // disabled, dropped `backend.mcp`, or changed its MCP launch config.
    for (const id of widgetRegistry.listIds()) {
      if (this.revokedMcpWidgets.has(id) && widgetHasMcpBackend(widgetRegistry.backendFor(id))) {
        this.revokedMcpWidgets.delete(id)
        this.emitMcpStatus({ widgetId: id, status: { state: 'stopped' } })
      }
    }
    for (const [id, mcpEntry] of [...this.mcpEntries]) {
      const spec = this.resolveMcpLaunchSpec(id)
      if (!spec) {
        void this.stopMcp(id, 'unloaded')
      } else if (mcpEntry.configSignature !== this.mcpConfigSignature(spec)) {
        void this.stopMcp(id, 'config-changed')
      }
    }
    this.notifyMcpRegistryChanged()
  }

  /** Current lifecycle status for `widgetId`. */
  status(widgetId: string): WidgetBackendStatus {
    if (!isValidWidgetId(widgetId)) return { state: 'stopped' }
    if (!this.allowBackends()) {
      if (this.entries.has(widgetId)) void this.stop(widgetId, 'kill-switch')
      return { state: 'stopped' }
    }
    if (!widgetRegistry.verify(widgetId) || !widgetRegistry.backendFor(widgetId)) {
      if (this.entries.has(widgetId)) void this.stop(widgetId, 'revoked')
      return { state: 'stopped' }
    }
    const entry = this.entries.get(widgetId)
    return entry ? { ...entry.status } : { state: 'stopped' }
  }

  /** Start `widgetId`'s companion if not already running/starting. */
  async start(widgetId: string): Promise<WidgetBackendStatus> {
    const validated = this.validateRunnable(widgetId)
    if (!validated.ok) {
      if (this.entries.has(widgetId)) await this.stop(widgetId, validated.stopReason)
      throw new Error(validated.error)
    }

    const { backend, entryPath, cwd, spaceId } = validated
    const sig = this.configSignature(widgetId, backend, entryPath)

    let entry = this.entries.get(widgetId)
    if (entry) {
      if (entry.status.state === 'running' && entry.child && entry.configSignature === sig) {
        return { ...entry.status }
      }
      if (entry.spawnPromise && entry.configSignature === sig) {
        await entry.spawnPromise
        return { ...entry.status }
      }
      if (entry.restartTimer) {
        clearTimeout(entry.restartTimer)
        entry.restartTimer = null
      }
      entry.configSignature = sig
      entry.spaceId = spaceId
    } else {
      entry = {
        widgetId,
        spaceId,
        configSignature: sig,
        status: { state: 'stopped' },
        child: null,
        spawnPromise: null,
        stopPromise: null,
        stopping: false,
        startedAt: 0,
        consecutiveCrashes: 0,
        restartTimer: null,
        nextRpcId: 1,
        pending: new Map(),
        stdoutBuf: '',
        stderrBuf: ''
      }
      this.entries.set(widgetId, entry)
    }

    await this.spawnProcess(entry, backend, entryPath, cwd)
    return { ...entry.status }
  }

  /** Stop and cleanly restart `widgetId`'s companion, resetting any crash cap. */
  async restart(widgetId: string): Promise<WidgetBackendStatus> {
    await this.stop(widgetId, 'restart')
    const entry = this.entries.get(widgetId)
    if (entry) entry.consecutiveCrashes = 0
    return this.start(widgetId)
  }

  // ===========================================================================
  // Companion MCP launch specs & managed stdio client lifecycle (WS55-7)
  // ===========================================================================

  /**
   * Derive the confined stdio launch spec for an approved, enabled widget with
   * `backend.mcp` enabled and `widgets.allowBackends === true`. Returns null
   * whenever any security gate, kill switch, confinement, or trust check fails.
   */
  resolveMcpLaunchSpec(widgetId: string): WidgetMcpLaunchSpec | null {
    if (!isValidWidgetId(widgetId)) return null
    if (!this.allowBackends()) return null
    if (!widgetRegistry.verify(widgetId)) return null
    const manifest = widgetRegistry.get(widgetId)
    const backend = widgetRegistry.backendFor(widgetId)
    if (!manifest || !backend || !widgetHasMcpBackend(backend)) return null
    if (!isWidgetEnabled(widgetId)) return null

    const dedicatedEntry =
      typeof backend.mcp === 'object' &&
      backend.mcp !== null &&
      typeof backend.mcp.entry === 'string' &&
      backend.mcp.entry.length > 0
    const relEntry = dedicatedEntry
      ? ((backend.mcp as { entry: string }).entry as string)
      : backend.entry
    const entryPath = resolveWidgetBackendEntry(widgetId, relEntry)
    if (!entryPath) return null
    try {
      if (!fs.statSync(entryPath).isFile()) return null
    } catch {
      // missing MCP entrypoint fails closed
      return null
    }

    const cwd = widgetWorkingDir(widgetId)
    if (!cwd) return null

    const runtime: WidgetBackendRuntime = backend.runtime ?? 'node'
    const dataDir = widgetDataDir(widgetId)
    let command: string
    let args: string[]
    let loginPath: string | undefined

    if (runtime === 'system-node') {
      const resolved = this.resolveSystemNodeFn(entryPath)
      command = resolved.command
      args = dedicatedEntry ? [...resolved.args] : [...resolved.args, '--mcp']
      loginPath = resolved.path
    } else {
      command = process.execPath
      args = dedicatedEntry ? [entryPath] : [entryPath, '--mcp']
    }

    const env = buildSanitizedBackendEnv({
      widgetId,
      dataDir,
      runtime,
      mode: 'mcp',
      allowlist: backend.env,
      sourceEnv: this.sourceEnv(),
      loginPath
    })
    const spaceId = widgetRegistry.projectOf(widgetId)?.spaceId

    return {
      widgetId,
      widgetName: manifest.name || widgetId,
      serverName: widgetMcpServerName(widgetId),
      attribution: widgetMcpAttribution(widgetId),
      command,
      args,
      cwd,
      env,
      runtime,
      entry: relEntry,
      entryPath,
      dedicatedEntry,
      environmentNames: Object.keys(env).sort(),
      ...(spaceId !== undefined ? { spaceId } : {}),
      source: widgetMcpSourceLabel(widgetId)
    }
  }

  /**
   * All active, approved widget MCP servers visible to `spaceId`.
   * Project-local widget MCP servers are strictly scoped to their owning space;
   * global and dev-linked widget MCP servers are available across all spaces.
   */
  listMcpLaunchSpecs(spaceId?: SpaceId | null): WidgetMcpLaunchSpec[] {
    if (!this.allowBackends()) return []
    const specs: WidgetMcpLaunchSpec[] = []
    for (const id of widgetRegistry.listIds()) {
      const spec = this.resolveMcpLaunchSpec(id)
      if (!spec) continue
      if (spec.spaceId !== undefined && spec.spaceId !== spaceId) continue
      specs.push(spec)
    }
    specs.sort((a, b) => a.widgetId.localeCompare(b.widgetId))
    return specs
  }

  /**
   * Re-verify trust, enabled state, kill switch, and space scoping for a
   * companion MCP request. Withdraws any running MCP process if no longer valid.
   */
  verifyMcpAccess(widgetId: string, spaceId?: SpaceId | null): WidgetMcpLaunchSpec | null {
    const spec = this.resolveMcpLaunchSpec(widgetId)
    if (!spec) {
      if (this.mcpEntries.has(widgetId)) {
        void this.stopMcp(widgetId, this.allowBackends() ? 'revoked' : 'kill-switch')
      }
      return null
    }
    if (spec.spaceId !== undefined && spec.spaceId !== spaceId) return null
    return spec
  }

  /** Current lifecycle status for `widgetId`'s companion MCP server. */
  mcpStatus(widgetId: string): WidgetMcpStatus {
    if (!isValidWidgetId(widgetId)) return { state: 'stopped' }
    if (this.revokedMcpWidgets.has(widgetId)) return { state: 'revoked' }
    if (!this.allowBackends()) {
      if (this.mcpEntries.has(widgetId)) void this.stopMcp(widgetId, 'kill-switch')
      return { state: 'stopped' }
    }
    if (!widgetRegistry.verify(widgetId)) {
      if (this.mcpEntries.has(widgetId)) void this.stopMcp(widgetId, 'revoked')
      return this.revokedMcpWidgets.has(widgetId) ? { state: 'revoked' } : { state: 'stopped' }
    }
    if (!widgetHasMcpBackend(widgetRegistry.backendFor(widgetId))) return { state: 'stopped' }
    const entry = this.mcpEntries.get(widgetId)
    return entry ? { ...entry.status } : { state: 'stopped' }
  }

  /** List tools advertised by `widgetId`'s companion MCP server (lazy-starts stdio process). */
  async listMcpTools(widgetId: string, spaceId?: SpaceId | null): Promise<Tool[]> {
    const spec = this.verifyMcpAccess(widgetId, spaceId)
    if (!spec) throw new Error(`Widget MCP server ${widgetMcpAttribution(widgetId)} is unavailable`)
    const client = await this.ensureMcpClient(spec)
    // Re-check after connect in case trust/settings changed mid-handshake.
    if (!this.verifyMcpAccess(widgetId, spaceId)) {
      await this.stopMcp(widgetId, 'revoked')
      throw new Error(`Widget MCP server ${widgetMcpAttribution(widgetId)} was withdrawn`)
    }
    const result = await client.listTools()
    return result.tools ?? []
  }

  /** Invoke a tool on `widgetId`'s companion MCP server after re-verifying access. */
  async callMcpTool(
    widgetId: string,
    toolName: string,
    args: Record<string, unknown>,
    spaceId?: SpaceId | null
  ): Promise<CallToolResult> {
    const spec = this.verifyMcpAccess(widgetId, spaceId)
    if (!spec) throw new Error(`Widget MCP server ${widgetMcpAttribution(widgetId)} is unavailable`)
    const client = await this.ensureMcpClient(spec)
    if (!this.verifyMcpAccess(widgetId, spaceId)) {
      await this.stopMcp(widgetId, 'revoked')
      throw new Error(`Widget MCP server ${widgetMcpAttribution(widgetId)} was withdrawn`)
    }
    const result = await client.callTool({ name: toolName, arguments: args })
    return result as CallToolResult
  }

  /** Stop and withdraw `widgetId`'s companion MCP process immediately. */
  async stopMcp(widgetId: string, reason = 'stopped'): Promise<void> {
    const entry = this.mcpEntries.get(widgetId)
    const spaceId = entry?.spaceId ?? widgetRegistry.projectOf(widgetId)?.spaceId ?? null

    if (reason === 'revoked') {
      this.revokedMcpWidgets.add(widgetId)
    } else if (reason === 'restart') {
      this.revokedMcpWidgets.delete(widgetId)
    }

    if (!entry) {
      if (reason === 'revoked') {
        console.info('[widget-backend] companion MCP server withdrawn', {
          widgetId,
          spaceId,
          reason
        })
        this.emitMcpStatus({ widgetId, status: { state: 'revoked' } })
        this.notifyMcpRegistryChanged()
      }
      return
    }
    if (entry.stopPromise) return entry.stopPromise

    const run = (async (): Promise<void> => {
      entry.stopping = true
      const client = entry.client
      const transport = entry.transport
      entry.client = null
      entry.transport = null
      entry.connectPromise = null

      try {
        if (client) await client.close()
        else if (transport) await transport.close()
      } catch (err) {
        // best-effort teardown; log diagnostic warning
        this.warnDiagnostic(
          'error closing companion MCP transport',
          { widgetId, spaceId, error: err instanceof Error ? err.message : String(err) },
          `mcp-close:${widgetId}`
        )
      }

      this.flushMcpStderr(entry)
      entry.stopping = false
      entry.stopPromise = null

      const nextStatus: WidgetMcpStatus =
        reason === 'revoked' ? { state: 'revoked' } : { state: 'stopped' }
      this.setMcpStatus(entry, nextStatus)
      recordWidgetBackendLog(widgetId, 'info', `companion MCP server stopped (${reason})`)
      console.info('[widget-backend] companion MCP server withdrawn', {
        widgetId,
        spaceId,
        reason
      })

      if (reason === 'revoked' || reason === 'unloaded' || reason === 'space-closed') {
        this.mcpEntries.delete(widgetId)
      }
      this.notifyMcpRegistryChanged()
    })()

    entry.stopPromise = run
    return run
  }

  /** Stop every running companion MCP process. */
  async stopAllMcp(reason = 'shutdown'): Promise<void> {
    const ids = [...this.mcpEntries.keys()]
    await Promise.all(ids.map((id) => this.stopMcp(id, reason)))
    this.notifyMcpRegistryChanged()
  }

  /**
   * Invoke a JSON-RPC 2.0 method on `widgetId`'s companion process.
   * Re-verifies kill switch, trust, and permissions before every call, and
   * lazy-starts the companion when currently `stopped`.
   */
  async call<T = unknown>(
    widgetId: string,
    method: string,
    args?: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<T> {
    if (typeof method !== 'string' || method.length === 0) {
      throw new Error('invalid method')
    }

    const validated = this.validateRunnable(widgetId)
    if (!validated.ok) {
      if (this.entries.has(widgetId)) void this.stop(widgetId, validated.stopReason)
      throw new Error(validated.error)
    }

    let entry = this.entries.get(widgetId)
    if (entry?.status.state === 'crashed') {
      throw new Error(
        entry.status.error ? `backend crashed: ${entry.status.error}` : 'backend crashed'
      )
    }

    if (!entry || (!entry.child && !entry.spawnPromise)) {
      await this.start(widgetId)
      entry = this.entries.get(widgetId)
    } else if (entry.spawnPromise) {
      await entry.spawnPromise
    }

    // Re-check after awaiting spawn: trust or kill switch may have flipped.
    if (!this.allowBackends() || !widgetRegistry.verify(widgetId)) {
      if (this.entries.has(widgetId)) void this.stop(widgetId, 'revoked')
      throw new Error('denied')
    }

    if (!entry || !entry.child || !entry.child.stdin || entry.child.stdin.destroyed) {
      throw new Error('backend not running')
    }

    const effectiveTimeout = this.clampTimeout(timeoutMs)
    const id = entry.nextRpcId++
    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params: args ?? {}
    })

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        entry!.pending.delete(id)
        reject(new Error(`backend call "${method}" timed out after ${effectiveTimeout}ms`))
      }, effectiveTimeout)

      entry!.pending.set(id, {
        method,
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      })

      try {
        entry!.child!.stdin!.write(`${payload}\n`, 'utf8', (err) => {
          if (!err) return
          const pending = entry!.pending.get(id)
          if (!pending) return
          clearTimeout(pending.timer)
          entry!.pending.delete(id)
          pending.reject(new Error(`failed to write to backend stdin: ${err.message}`))
        })
      } catch (err) {
        const pending = entry!.pending.get(id)
        if (pending) {
          clearTimeout(pending.timer)
          entry!.pending.delete(id)
        }
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  /** Cleanly stop one companion process (`SIGTERM` → grace timeout → `SIGKILL`) and its MCP process. */
  async stop(widgetId: string, reason = 'stopped'): Promise<void> {
    const mcpStop = this.stopMcp(widgetId, reason)
    const entry = this.entries.get(widgetId)
    if (!entry) {
      await mcpStop
      return
    }
    if (entry.stopPromise) {
      await Promise.all([entry.stopPromise, mcpStop])
      return
    }

    const run = (async (): Promise<void> => {
      if (entry.restartTimer) {
        clearTimeout(entry.restartTimer)
        entry.restartTimer = null
      }

      entry.stopping = true
      this.rejectAllPending(entry, new Error(`backend stopped (${reason})`))

      const child = entry.child
      entry.child = null
      entry.spawnPromise = null

      if (child) {
        await this.terminateChild(child, widgetId)
        recordWidgetBackendLog(widgetId, 'info', `companion stopped (${reason})`)
        console.info('[widget-backend] companion stopped', { widgetId, reason })
      }

      entry.stopping = false
      entry.stopPromise = null
      if (reason === 'disabled' || reason === 'kill-switch' || reason === 'restart') {
        entry.consecutiveCrashes = 0
      }
      this.setStatus(entry, { state: 'stopped' })
      if (reason === 'revoked' || reason === 'unloaded' || reason === 'space-closed') {
        this.entries.delete(widgetId)
      }
    })()

    entry.stopPromise = run
    await Promise.all([run, mcpStop])
  }

  /** Stop every project-local companion (RPC + MCP) belonging to `spaceId`. */
  async stopForSpace(spaceId: SpaceId): Promise<void> {
    const ids = new Set<string>()
    for (const [id, entry] of this.entries) {
      const projectSpace = entry.spaceId ?? widgetRegistry.projectOf(id)?.spaceId
      if (projectSpace === spaceId) ids.add(id)
    }
    for (const [id, entry] of this.mcpEntries) {
      const projectSpace = entry.spaceId ?? widgetRegistry.projectOf(id)?.spaceId
      if (projectSpace === spaceId) ids.add(id)
    }
    await Promise.all([...ids].map((id) => this.stop(id, 'space-closed')))
  }

  /** Stop every running or backing-off companion process (RPC + MCP). */
  async stopAll(reason = 'shutdown'): Promise<void> {
    const ids = new Set<string>([...this.entries.keys(), ...this.mcpEntries.keys()])
    await Promise.all([...ids].map((id) => this.stop(id, reason)))
  }

  /** Tear down watchers and stop all running processes (used in tests and shutdown). */
  async dispose(): Promise<void> {
    for (const off of this.disposers) off()
    this.disposers = []
    this.installed = false
    await this.stopAll('dispose')
    this.entries.clear()
    this.mcpEntries.clear()
    this.revokedMcpWidgets.clear()
  }

  // ===========================================================================
  // Internals
  // ===========================================================================

  private clampTimeout(raw: number | undefined): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
      return this.defaultCallTimeoutMs
    }
    return Math.min(Math.max(100, Math.round(raw)), this.maxCallTimeoutMs)
  }

  private configSignature(
    widgetId: string,
    backend: WidgetBackendConfig,
    resolvedEntry?: string
  ): string {
    const entry = resolvedEntry ?? resolveWidgetBackendEntry(widgetId, backend.entry) ?? ''
    return JSON.stringify({
      entry,
      runtime: backend.runtime ?? 'node',
      env: backend.env ?? [],
      restartPolicy: backend.restartPolicy ?? 'never'
    })
  }

  private validateRunnable(widgetId: string):
    | {
        ok: true
        backend: WidgetBackendConfig
        entryPath: string
        cwd: string
        spaceId?: SpaceId
      }
    | { ok: false; error: string; stopReason: string } {
    if (!isValidWidgetId(widgetId)) {
      return { ok: false, error: 'denied', stopReason: 'revoked' }
    }
    if (!this.allowBackends()) {
      return {
        ok: false,
        error: 'companion backends are disabled by settings',
        stopReason: 'kill-switch'
      }
    }
    if (!widgetRegistry.verify(widgetId)) {
      return { ok: false, error: 'denied', stopReason: 'revoked' }
    }
    const backend = widgetRegistry.backendFor(widgetId)
    if (!backend) {
      return { ok: false, error: 'denied', stopReason: 'revoked' }
    }
    if (!isWidgetEnabled(widgetId)) {
      return { ok: false, error: 'widget is disabled', stopReason: 'disabled' }
    }
    const entryPath = resolveWidgetBackendEntry(widgetId, backend.entry)
    if (!entryPath) {
      return {
        ok: false,
        error: `backend.entry "${backend.entry}" escapes the widget folder`,
        stopReason: 'invalid'
      }
    }
    try {
      if (!fs.statSync(entryPath).isFile()) {
        return {
          ok: false,
          error: `backend.entry "${backend.entry}" is not a file`,
          stopReason: 'invalid'
        }
      }
    } catch {
      // missing file fails closed before spawn
      return {
        ok: false,
        error: `backend.entry "${backend.entry}" not found`,
        stopReason: 'invalid'
      }
    }
    const cwd = widgetWorkingDir(widgetId)
    if (!cwd) {
      return { ok: false, error: 'denied', stopReason: 'invalid' }
    }
    const spaceId = widgetRegistry.projectOf(widgetId)?.spaceId
    return { ok: true, backend, entryPath, cwd, spaceId }
  }

  private async spawnProcess(
    entry: ManagedBackend,
    backend: WidgetBackendConfig,
    entryPath: string,
    cwd: string
  ): Promise<void> {
    const widgetId = entry.widgetId
    const runtime: WidgetBackendRuntime = backend.runtime ?? 'node'
    const dataDir = widgetDataDir(widgetId)

    try {
      fs.mkdirSync(dataDir, { recursive: true })
    } catch (err) {
      // non-fatal: companion may still run read-only even if dataDir could not be pre-created
      this.warnDiagnostic(
        'could not pre-create widget data dir',
        { widgetId, error: err instanceof Error ? err.message : String(err) },
        `datadir:${widgetId}`
      )
    }

    let command: string
    let args: string[]
    let loginPath: string | undefined

    if (runtime === 'system-node') {
      const resolved = this.resolveSystemNodeFn(entryPath)
      command = resolved.command
      args = resolved.args
      loginPath = resolved.path
    } else {
      command = process.execPath
      args = [entryPath]
    }

    const env = buildSanitizedBackendEnv({
      widgetId,
      dataDir,
      runtime,
      allowlist: backend.env,
      sourceEnv: this.sourceEnv(),
      loginPath
    })

    entry.stopping = false
    entry.stdoutBuf = ''
    entry.stderrBuf = ''
    this.setStatus(entry, { state: 'starting' })
    recordWidgetBackendLog(widgetId, 'info', `starting companion (${runtime}: ${backend.entry})`)
    console.info('[widget-backend] spawning companion', {
      widgetId,
      runtime,
      entry: backend.entry
    })

    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: !isWindows()
    })

    entry.child = child
    entry.startedAt = Date.now()

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.handleStdout(entry, chunk))

    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => this.handleStderr(entry, chunk))

    child.stdin?.on('error', (err) => {
      // EPIPE when child exits mid-write is handled via pending rejections / exit listener
      if ((err as NodeJS.ErrnoException).code !== 'EPIPE') {
        this.warnDiagnostic(
          'companion stdin error',
          { widgetId, error: err.message },
          `stdin:${widgetId}`
        )
      }
    })

    let settleSpawn!: { resolve: () => void; reject: (err: Error) => void }
    let spawnSettled = false
    const spawnPromise = new Promise<void>((resolve, reject) => {
      settleSpawn = { resolve, reject }
    })
    entry.spawnPromise = spawnPromise

    child.once('spawn', () => {
      if (entry.child !== child) return
      spawnSettled = true
      entry.spawnPromise = null
      this.setStatus(entry, { state: 'running' })
      recordWidgetBackendLog(widgetId, 'info', `companion running (pid ${child.pid ?? 'unknown'})`)
      settleSpawn.resolve()
    })

    child.once('error', (err) => {
      const msg = `failed to spawn companion (${runtime}): ${err.message}`
      recordWidgetBackendLog(widgetId, 'error', msg)
      this.warnDiagnostic(
        'companion spawn failed',
        { widgetId, runtime, error: err.message },
        `spawn:${widgetId}`
      )
      if (entry.child === child) {
        entry.child = null
        entry.spawnPromise = null
        this.rejectAllPending(entry, new Error(msg))
        this.setStatus(entry, { state: 'crashed', error: msg })
      }
      if (!spawnSettled) {
        spawnSettled = true
        settleSpawn.reject(new Error(msg))
      }
    })

    child.once('exit', (code, signal) => {
      const wasCurrent = entry.child === child
      if (wasCurrent) {
        entry.child = null
        entry.spawnPromise = null
      }
      this.flushResidualLogs(entry)
      const exitMsg =
        signal !== null
          ? `companion exited on signal ${signal}`
          : `companion exited with code ${code ?? 'unknown'}`

      if (!spawnSettled) {
        spawnSettled = true
        settleSpawn.reject(new Error(exitMsg))
      }
      if (!wasCurrent || entry.stopping) return

      this.rejectAllPending(entry, new Error(exitMsg))
      this.handleUnexpectedExit(entry, code, signal, exitMsg)
    })

    await spawnPromise
  }

  private handleUnexpectedExit(
    entry: ManagedBackend,
    code: number | null,
    signal: NodeJS.Signals | null,
    exitMsg: string
  ): void {
    const widgetId = entry.widgetId
    const cleanExit = code === 0 && signal === null
    recordWidgetBackendLog(widgetId, cleanExit ? 'info' : 'error', exitMsg)

    if (cleanExit) {
      entry.consecutiveCrashes = 0
      this.setStatus(entry, { state: 'stopped' })
      return
    }

    const validated = this.validateRunnable(widgetId)
    if (!validated.ok) {
      this.setStatus(entry, { state: 'stopped' })
      return
    }

    const policy = validated.backend.restartPolicy ?? 'never'
    if (policy !== 'on-failure') {
      this.setStatus(entry, { state: 'crashed', error: exitMsg })
      this.warnDiagnostic(
        'companion crashed (restartPolicy: never)',
        { widgetId, code, signal, error: exitMsg },
        `crash:${widgetId}`
      )
      return
    }

    const uptimeMs = Date.now() - entry.startedAt
    if (uptimeMs >= this.stableUptimeMs) {
      entry.consecutiveCrashes = 0
    }
    entry.consecutiveCrashes += 1

    if (entry.consecutiveCrashes > this.maxRestarts) {
      const error = `crashed ${entry.consecutiveCrashes} times; last error: ${exitMsg}`
      recordWidgetBackendLog(widgetId, 'error', `restart cap reached: ${error}`)
      this.setStatus(entry, { state: 'crashed', error })
      this.warnDiagnostic(
        'companion exceeded restart cap; staying crashed',
        {
          widgetId,
          attempts: entry.consecutiveCrashes,
          maxRestarts: this.maxRestarts,
          error: exitMsg
        },
        `crash-cap:${widgetId}`
      )
      return
    }

    const delayMs = Math.min(
      this.backoffBaseMs * 2 ** (entry.consecutiveCrashes - 1),
      this.backoffMaxMs
    )
    recordWidgetBackendLog(
      widgetId,
      'warning',
      `scheduling restart #${entry.consecutiveCrashes} in ${delayMs}ms`
    )
    this.warnDiagnostic(
      'companion exited unexpectedly; scheduling backoff restart',
      { widgetId, attempt: entry.consecutiveCrashes, delayMs, code, signal },
      `backoff:${widgetId}`
    )
    this.setStatus(entry, {
      state: 'starting',
      error: `restarting in ${delayMs}ms (${exitMsg})`
    })

    entry.restartTimer = setTimeout(() => {
      entry.restartTimer = null
      const recheck = this.validateRunnable(widgetId)
      if (!recheck.ok) {
        this.setStatus(entry, { state: 'stopped' })
        return
      }
      void this.spawnProcess(entry, recheck.backend, recheck.entryPath, recheck.cwd).catch(
        (err) => {
          // spawnProcess records error/status; avoid unhandled rejection
          this.warnDiagnostic(
            'backoff restart spawn failed',
            { widgetId, error: err instanceof Error ? err.message : String(err) },
            `backoff-spawn:${widgetId}`
          )
        }
      )
    }, delayMs)
  }

  private handleStdout(entry: ManagedBackend, chunk: string): void {
    entry.stdoutBuf += chunk
    if (Buffer.byteLength(entry.stdoutBuf, 'utf8') > MAX_STDOUT_BUFFER_BYTES) {
      const msg = 'companion stdout line exceeded 4 MiB buffer cap; dropping chunk'
      entry.stdoutBuf = ''
      recordWidgetBackendLog(entry.widgetId, 'error', msg)
      this.warnDiagnostic(msg, { widgetId: entry.widgetId }, `stdout-overflow:${entry.widgetId}`)
      return
    }

    let nl: number
    while ((nl = entry.stdoutBuf.indexOf('\n')) !== -1) {
      const rawLine = entry.stdoutBuf.slice(0, nl).replace(/\r$/, '')
      entry.stdoutBuf = entry.stdoutBuf.slice(nl + 1)
      if (rawLine.length === 0) continue
      this.processStdoutLine(entry, rawLine)
    }
  }

  private processStdoutLine(entry: ManagedBackend, line: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      // Non-JSON stdout is captured as a backend dev log line.
      recordWidgetBackendLog(entry.widgetId, 'info', line)
      return
    }

    if (!isRecord(parsed) || parsed.jsonrpc !== '2.0') {
      recordWidgetBackendLog(entry.widgetId, 'info', line)
      return
    }

    // JSON-RPC 2.0 response (has numeric/string id matching an outstanding call).
    if (typeof parsed.id === 'number') {
      const pending = entry.pending.get(parsed.id)
      if (!pending) return
      clearTimeout(pending.timer)
      entry.pending.delete(parsed.id)

      if ('error' in parsed && parsed.error !== undefined && parsed.error !== null) {
        const errObj = parsed.error
        const message =
          isRecord(errObj) && typeof errObj.message === 'string'
            ? errObj.message
            : typeof errObj === 'string'
              ? errObj
              : JSON.stringify(errObj)
        pending.reject(new Error(message || 'backend RPC error'))
      } else {
        pending.resolve(parsed.result)
      }
      return
    }

    // JSON-RPC 2.0 server-initiated notification (no id, string method).
    if (typeof parsed.method === 'string' && parsed.method.length > 0 && parsed.id === undefined) {
      const payload: WidgetBackendEvent = {
        widgetId: entry.widgetId,
        event: parsed.method,
        payload: parsed.params
      }
      this.emitEventFn(payload)
      for (const listener of this.eventListeners) listener(payload)
      return
    }

    // Unrecognized JSON-RPC frame (e.g. missing method/id): log for debugging.
    recordWidgetBackendLog(entry.widgetId, 'warning', line)
  }

  private handleStderr(entry: ManagedBackend, chunk: string): void {
    entry.stderrBuf += chunk
    if (Buffer.byteLength(entry.stderrBuf, 'utf8') > MAX_STDOUT_BUFFER_BYTES) {
      entry.stderrBuf = entry.stderrBuf.slice(-4096)
    }
    let nl: number
    while ((nl = entry.stderrBuf.indexOf('\n')) !== -1) {
      const line = entry.stderrBuf.slice(0, nl).replace(/\r$/, '')
      entry.stderrBuf = entry.stderrBuf.slice(nl + 1)
      if (line.length > 0) recordWidgetBackendLog(entry.widgetId, 'error', line)
    }
  }

  private flushResidualLogs(entry: ManagedBackend): void {
    const out = entry.stdoutBuf.replace(/\r$/, '')
    entry.stdoutBuf = ''
    if (out.length > 0) this.processStdoutLine(entry, out)

    const err = entry.stderrBuf.replace(/\r$/, '')
    entry.stderrBuf = ''
    if (err.length > 0) recordWidgetBackendLog(entry.widgetId, 'error', err)
  }

  private rejectAllPending(entry: ManagedBackend, err: Error): void {
    for (const pending of entry.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(err)
    }
    entry.pending.clear()
  }

  private setStatus(entry: ManagedBackend, next: WidgetBackendStatus): void {
    if (entry.status.state === next.state && entry.status.error === next.error) return
    entry.status = next
    const event: WidgetBackendStatusEvent = {
      widgetId: entry.widgetId,
      status: { ...next }
    }
    this.emitStatusFn(event)
    for (const listener of this.statusListeners) listener(event)
  }

  private terminateChild(child: ChildProcess, widgetId: string): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()

    return new Promise<void>((resolve) => {
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(killTimer)
        clearTimeout(forceResolveTimer)
        resolve()
      }

      child.once('exit', finish)
      child.once('close', finish)

      try {
        child.stdin?.end()
      } catch {
        // stdin already closed
      }

      this.signalChild(child, 'SIGTERM')

      const killTimer = setTimeout(() => {
        if (done) return
        this.warnDiagnostic(
          'companion did not exit after SIGTERM; sending SIGKILL',
          { widgetId, pid: child.pid },
          `sigkill:${widgetId}`
        )
        this.signalChild(child, 'SIGKILL')
      }, this.stopGraceMs)

      // Never hang app quit or stop() indefinitely if the OS delays reaping.
      const forceResolveTimer = setTimeout(finish, this.stopGraceMs + 1000)
    })
  }

  private signalChild(child: ChildProcess, signal: NodeJS.Signals): void {
    if (child.pid === undefined) return
    killProcessGroup(child, signal)
    try {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal)
      }
    } catch {
      // process already exited
    }
  }

  private warnDiagnostic(msg: string, data: Record<string, unknown>, collapseKey: string): void {
    const now = Date.now()
    const collapsed = this.crashCollapser(collapseKey, now)
    if (!collapsed.report) return
    if (!this.warnBudget(now)) return
    console.warn(`[widget-backend] ${msg}`, {
      ...data,
      ...(collapsed.repeats > 0 ? { repeats: collapsed.repeats } : {})
    })
  }

  // ===========================================================================
  // Companion MCP internals (WS55-7)
  // ===========================================================================

  private mcpConfigSignature(spec: WidgetMcpLaunchSpec): string {
    return JSON.stringify({
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      env: spec.env
    })
  }

  private async ensureMcpClient(spec: WidgetMcpLaunchSpec): Promise<Client> {
    const { widgetId } = spec
    const sig = this.mcpConfigSignature(spec)
    let entry = this.mcpEntries.get(widgetId)

    if (entry) {
      if (entry.client && entry.status.state === 'running' && entry.configSignature === sig) {
        return entry.client
      }
      if (entry.connectPromise && entry.configSignature === sig) {
        return entry.connectPromise
      }
      if (entry.client || entry.transport) {
        await this.stopMcp(widgetId, 'config-changed')
        entry = this.mcpEntries.get(widgetId)
      }
    }

    if (!entry) {
      entry = {
        widgetId,
        spaceId: spec.spaceId,
        configSignature: sig,
        status: { state: 'stopped' },
        client: null,
        transport: null,
        connectPromise: null,
        stopPromise: null,
        stopping: false,
        stderrBuf: ''
      }
      this.mcpEntries.set(widgetId, entry)
    } else {
      entry.spaceId = spec.spaceId
      entry.configSignature = sig
      entry.stderrBuf = ''
    }

    const managed = entry
    this.revokedMcpWidgets.delete(widgetId)
    this.setMcpStatus(managed, { state: 'starting' })

    const connect = (async (): Promise<Client> => {
      try {
        fs.mkdirSync(widgetDataDir(widgetId), { recursive: true })
      } catch (err) {
        // non-fatal: companion MCP may still operate read-only without pre-created dataDir
        this.warnDiagnostic(
          'could not pre-create widget data dir for MCP companion',
          {
            widgetId,
            spaceId: spec.spaceId ?? null,
            error: err instanceof Error ? err.message : String(err)
          },
          `mcp-datadir:${widgetId}`
        )
      }

      const transport = new StdioClientTransport({
        command: spec.command,
        args: spec.args,
        env: spec.env,
        cwd: spec.cwd,
        stderr: 'pipe'
      })

      // Attach stderr listener before start() so early startup logs are never lost.
      transport.stderr?.on('data', (chunk: Buffer | string) => {
        const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
        this.handleMcpStderr(managed, text)
      })

      const client = new Client({
        name: 'kleron-widget-mcp-bridge',
        version: '1.0.0'
      })

      managed.transport = transport
      managed.client = client
      managed.stopping = false

      transport.onerror = (err) => {
        const msg = err instanceof Error ? err.message : String(err)
        recordWidgetBackendLog(widgetId, 'error', `companion MCP error: ${msg}`)
        this.warnDiagnostic(
          'companion MCP transport error',
          { widgetId, spaceId: spec.spaceId ?? null, error: msg },
          `mcp-error:${widgetId}`
        )
      }

      transport.onclose = () => {
        if (managed.transport !== transport) return
        this.flushMcpStderr(managed)
        managed.client = null
        managed.transport = null
        managed.connectPromise = null
        if (managed.stopping) return
        const msg = 'companion MCP process exited unexpectedly'
        recordWidgetBackendLog(widgetId, 'error', msg)
        this.warnDiagnostic(
          msg,
          { widgetId, spaceId: spec.spaceId ?? null },
          `mcp-exit:${widgetId}`
        )
        this.setMcpStatus(managed, { state: 'crashed', error: msg })
      }

      recordWidgetBackendLog(
        widgetId,
        'info',
        `starting companion MCP server (${spec.runtime}: ${spec.entry}${spec.dedicatedEntry ? '' : ' --mcp'})`
      )
      console.info('[widget-backend] spawning companion MCP server', {
        widgetId,
        spaceId: spec.spaceId ?? null,
        serverName: spec.serverName,
        runtime: spec.runtime,
        entry: spec.entry,
        dedicatedEntry: spec.dedicatedEntry
      })

      try {
        await client.connect(transport)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.flushMcpStderr(managed)
        try {
          await transport.close()
        } catch {
          // transport already closed or never spawned
        }
        if (managed.transport === transport) {
          managed.client = null
          managed.transport = null
          managed.connectPromise = null
        }
        if (!managed.stopping) {
          recordWidgetBackendLog(widgetId, 'error', `companion MCP failed to start: ${msg}`)
          this.warnDiagnostic(
            'companion MCP failed to start',
            { widgetId, spaceId: spec.spaceId ?? null, error: msg },
            `mcp-start:${widgetId}`
          )
          this.setMcpStatus(managed, { state: 'crashed', error: msg })
        }
        throw new Error(`Widget MCP server ${spec.attribution} failed to start: ${msg}`)
      }

      if (managed.transport !== transport || managed.stopping) {
        try {
          await client.close()
        } catch {
          // already closed
        }
        throw new Error(`Widget MCP server ${spec.attribution} was stopped while starting`)
      }

      managed.connectPromise = null
      this.setMcpStatus(managed, { state: 'running' })
      recordWidgetBackendLog(
        widgetId,
        'info',
        `companion MCP server running (${spec.serverName}, pid ${transport.pid ?? 'unknown'})`
      )
      return client
    })()

    managed.connectPromise = connect
    return connect
  }

  private handleMcpStderr(entry: ManagedMcpBackend, chunk: string): void {
    entry.stderrBuf += chunk
    if (Buffer.byteLength(entry.stderrBuf, 'utf8') > MAX_STDOUT_BUFFER_BYTES) {
      entry.stderrBuf = entry.stderrBuf.slice(-4096)
    }
    let nl: number
    while ((nl = entry.stderrBuf.indexOf('\n')) !== -1) {
      const line = entry.stderrBuf.slice(0, nl).replace(/\r$/, '')
      entry.stderrBuf = entry.stderrBuf.slice(nl + 1)
      if (line.length > 0) recordWidgetBackendLog(entry.widgetId, 'error', line)
    }
  }

  private flushMcpStderr(entry: ManagedMcpBackend): void {
    const err = entry.stderrBuf.replace(/\r$/, '')
    entry.stderrBuf = ''
    if (err.length > 0) recordWidgetBackendLog(entry.widgetId, 'error', err)
  }

  private setMcpStatus(entry: ManagedMcpBackend, next: WidgetMcpStatus): void {
    if (entry.status.state === next.state && entry.status.error === next.error) return
    entry.status = next
    this.emitMcpStatus({ widgetId: entry.widgetId, status: { ...next } })
  }

  private emitMcpStatus(event: WidgetMcpStatusEvent): void {
    this.emitMcpStatusFn(event)
    for (const listener of this.mcpStatusListeners) listener(event)
  }

  private notifyMcpRegistryChanged(): void {
    for (const listener of this.mcpRegistryListeners) listener()
  }
}

export const widgetBackendManager = new WidgetBackendManager()
