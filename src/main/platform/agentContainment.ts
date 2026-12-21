/**
 * Per-agent memory containment on Linux via systemd transient user scopes.
 *
 * Every agent CLI (Claude, Codex, Cursor, ACP agents, one-shot delegates, and
 * Kleron-hosted tool shells) runs inside its own `systemd-run --user --scope`
 * cgroup capped with `MemoryMax`, `MemorySwapMax=0`, and `OOMPolicy=kill`.
 * When a runaway tool command allocates past the cap, the kernel OOM-kills
 * only that agent's scope (`Result=oom-kill`) while Kleron and all other
 * spaces, chats, and Familiars keep running.
 *
 * Platform scope:
 * - Linux with a reachable systemd user manager: active.
 * - Linux without a systemd user manager (containers, WSL1, non-systemd init):
 *   falls back to unwrapped spawns with a one-time warning and diagnostics record.
 * - macOS / Windows: out of scope for this module (no-op pass-through).
 *   Future equivalents: Windows Job Objects (`JOB_OBJECT_LIMIT_JOB_MEMORY` /
 *   `JOB_OBJECT_LIMIT_PROCESS_MEMORY`) and macOS per-process limits / Jetsam.
 *
 * Follow-up candidates outside agent CLIs (not wrapped here):
 * - Interactive `node-pty` terminals (`src/main/platform/ptyHelper.ts`)
 * - Language servers (`src/main/services/lsp/transport.ts`)
 * - Preview dev servers (`src/main/preview/PreviewServerLifecycle.ts`)
 *
 * Electron-free at top level so unit tests can import this module without
 * Electron stubs (same pattern as `keepAwake.ts`).
 */

import { execFile, execFileSync } from 'child_process'
import os from 'os'
import { resolveMemoryLimitBytes, type AgentMemoryLimit } from '../../shared/agentMemory'
import type { SpawnTarget } from './executable'

/**
 * Generous task ceiling for ungated agent scopes.
 *
 * Caution (WS61-10): under `TasksMax=128`, codex-cli panicked spawning worker
 * threads (`os error 11`) and failed OPEN on its PreToolUse policy hook.
 * Gated sessions omit `TasksMax` entirely; ungated sessions get wide headroom
 * (4096 tasks) so compilers/test runners work while fork bombs stay bounded.
 */
export const DEFAULT_UNGATED_TASKS_MAX = 4096

const UNIT_PREFIX = 'kleron-agent'
const PROBE_TIMEOUT_MS = 3000
const SYSTEMCTL_TIMEOUT_MS = 2000
/** Backoff delays (ms) while waiting for systemd to transition an OOM'd scope out of active. */
const INSPECT_RETRY_DELAYS_MS = [25, 50, 100, 150] as const
/** Sentinel systemd prints for unset uint64 properties (`UINT64_MAX`). */
const SYSTEMD_UINT64_UNSET = '18446744073709551615'

export interface AgentContainmentRequest {
  /** Short label identifying the agent/caller (e.g. `'claude'`, `'codex'`, `'acp-agy'`, `'delegate'`). */
  role: string
  /** Optional conversationId or jobId for diagnostics correlation. */
  sessionKey?: string
  /**
   * True when a policy gate / PreToolUse hook is attached to this session.
   * Omits `TasksMax` so thread/process limits can never starve the gate hook (WS61-10).
   */
  gated?: boolean
  /** Explicit cap override in bytes (`null` disables containment). Defaults to `agents.memoryLimit`. */
  memoryLimitBytes?: number | null
}

export interface AgentOomResult {
  oomKilled: boolean
  /** Systemd `Result` property (e.g. `'oom-kill'`, `'success'`, `'signal'`). */
  unitResult?: string
  /** Peak memory usage in bytes reported by systemd (`MemoryPeak`), when available. */
  memoryPeakBytes?: number
  /** Configured memory cap in bytes for this scope. */
  memoryLimitBytes: number
  /** Systemd transient scope unit name. */
  unitName: string
}

export interface AgentScopeExitHint {
  code?: number | null
  signal?: string | null
}

export interface AgentScopeHandle {
  readonly unitName: string
  readonly memoryLimitBytes: number
  readonly role: string
  readonly sessionKey?: string
  /**
   * Inspect systemd after the contained process exits to determine whether the
   * kernel cgroup OOM killer terminated the scope (`Result=oom-kill`). Resets
   * any failed transient unit so `systemctl --user --failed` stays clean.
   * Idempotent: caches the promise after the first call.
   */
  inspectExit(exit?: AgentScopeExitHint): Promise<AgentOomResult>
}

export interface ContainedSpawn extends SpawnTarget {
  /** Scope handle when wrapped in a systemd transient scope, else `null`. */
  scope: AgentScopeHandle | null
}

export interface AgentOomRecord {
  role: string
  conversationId?: string
  unitName: string
  memoryLimitBytes: number
  memoryPeakBytes?: number
}

export interface ContainmentDiagnosticEntry {
  level: 'warn' | 'error'
  tag: 'process:agent-oom-kill' | 'process:containment-unavailable'
  msg: string
  data: Record<string, unknown>
}

export type SystemdProbeResult = { ok: true } | { ok: false; reason: string }

export interface AgentContainmentDeps {
  platform: NodeJS.Platform
  totalmem(): number
  pid: number
  getMemoryLimitSetting(): AgentMemoryLimit | string
  probeSystemd(): SystemdProbeResult
  queryUnit(unitName: string): Promise<Record<string, string> | null>
  resetFailedUnit(unitName: string): void
  warn(message: string): void
  recordDiagnostic(entry: ContainmentDiagnosticEntry): void
  sleep(ms: number): Promise<void>
}

export interface AgentContainment {
  wrap(target: SpawnTarget, req: AgentContainmentRequest): ContainedSpawn
  recordOom(details: AgentOomRecord): void
}

function sanitizeUnitSegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  return cleaned || 'cli'
}

/** Parse `Key=Value` output from `systemctl --user show`. */
export function parseSystemdProperties(stdout: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    result[line.slice(0, eq)] = line.slice(eq + 1)
  }
  return result
}

/** Parse systemd `MemoryPeak` bytes, ignoring `[not set]`, `infinity`, and `UINT64_MAX`. */
export function parseMemoryPeakBytes(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (
    !trimmed ||
    trimmed === '[not set]' ||
    trimmed === 'infinity' ||
    trimmed === SYSTEMD_UINT64_UNSET
  ) {
    return undefined
  }
  if (!/^\d+$/.test(trimmed)) return undefined
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

let probeSequence = 0

/**
 * Live check that `systemd-run --user --scope` works in this environment.
 * Uses `--collect` so the short-lived probe unit leaves no residue behind.
 */
export function probeSystemdUserManager(): SystemdProbeResult {
  const unitName = `kleron-probe-${process.pid}-${++probeSequence}.scope`
  try {
    execFileSync(
      'systemd-run',
      [
        '--user',
        '--scope',
        '--quiet',
        '--collect',
        `--unit=${unitName}`,
        '-p',
        'MemoryAccounting=yes',
        '-p',
        'MemoryMax=64M',
        '--',
        'true'
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], timeout: PROBE_TIMEOUT_MS }
    )
    return { ok: true }
  } catch (err) {
    const stderr = (err as { stderr?: Buffer | string }).stderr
    const stderrText =
      typeof stderr === 'string'
        ? stderr.trim()
        : Buffer.isBuffer(stderr)
          ? stderr.toString('utf8').trim()
          : ''
    const firstLine = stderrText.split('\n')[0]?.trim()
    const fallback = err instanceof Error ? err.message : String(err)
    return { ok: false, reason: firstLine || fallback }
  }
}

export function querySystemdUnit(unitName: string): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    execFile(
      'systemctl',
      ['--user', 'show', '--property=ActiveState,Result,MemoryPeak', unitName],
      { timeout: SYSTEMCTL_TIMEOUT_MS, encoding: 'utf8' },
      (err, stdout) => {
        if (err && !stdout) {
          resolve(null)
          return
        }
        resolve(parseSystemdProperties(stdout ?? ''))
      }
    )
  })
}

export function resetSystemdFailedUnit(unitName: string): void {
  try {
    execFile(
      'systemctl',
      ['--user', 'reset-failed', unitName],
      { timeout: SYSTEMCTL_TIMEOUT_MS },
      () => {
        // best-effort cleanup: the scope may already have been collected by systemd
      }
    )
  } catch {
    // best-effort cleanup: systemctl unavailable or already cleaned up
  }
}

export function createAgentContainment(deps: AgentContainmentDeps): AgentContainment {
  let unitSequence = 0
  let probeResult: SystemdProbeResult | null = null
  let warnedUnavailable = false

  const ensureAvailable = (): boolean => {
    if (probeResult === null) {
      probeResult = deps.probeSystemd()
    }
    if (!probeResult.ok && !warnedUnavailable) {
      warnedUnavailable = true
      deps.warn(
        `[agent-containment] systemd user scopes unavailable (${probeResult.reason}); ` +
          'agent CLIs will run without per-session memory containment'
      )
      deps.recordDiagnostic({
        level: 'warn',
        tag: 'process:containment-unavailable',
        msg: 'Linux systemd user manager unavailable; running agent CLIs without memory containment',
        data: { reason: probeResult.reason }
      })
    }
    return probeResult.ok
  }

  return {
    wrap(target: SpawnTarget, req: AgentContainmentRequest): ContainedSpawn {
      const memoryLimitBytes =
        req.memoryLimitBytes !== undefined
          ? req.memoryLimitBytes
          : resolveMemoryLimitBytes(deps.getMemoryLimitSetting(), deps.totalmem())

      if (memoryLimitBytes === null || memoryLimitBytes <= 0) {
        return { command: target.command, args: target.args, scope: null }
      }

      // macOS and Windows are out of scope; leave their spawns untouched without warning.
      if (deps.platform !== 'linux') {
        return { command: target.command, args: target.args, scope: null }
      }

      if (!ensureAvailable()) {
        return { command: target.command, args: target.args, scope: null }
      }

      const roleSlug = sanitizeUnitSegment(req.role)
      const unitName = `${UNIT_PREFIX}-${roleSlug}-${deps.pid}-${++unitSequence}.scope`

      const systemdArgs: string[] = [
        '--user',
        '--scope',
        '--quiet',
        `--unit=${unitName}`,
        `--description=Kleron agent (${roleSlug})`,
        '-p',
        'MemoryAccounting=yes',
        '-p',
        `MemoryMax=${memoryLimitBytes}`,
        '-p',
        'MemorySwapMax=0',
        '-p',
        'OOMPolicy=kill'
      ]
      if (!req.gated) {
        systemdArgs.push('-p', `TasksMax=${DEFAULT_UNGATED_TASKS_MAX}`)
      }
      systemdArgs.push('--', target.command, ...target.args)

      let cachedInspection: Promise<AgentOomResult> | null = null

      const inspectOnce = async (exit?: AgentScopeExitHint): Promise<AgentOomResult> => {
        // Fast path: a clean exit code 0 with no signal cannot be an OOM kill.
        if (exit && exit.code === 0 && !exit.signal) {
          return {
            oomKilled: false,
            unitResult: 'success',
            memoryLimitBytes,
            unitName
          }
        }

        let props = await deps.queryUnit(unitName)
        for (const delayMs of INSPECT_RETRY_DELAYS_MS) {
          if (!props) break
          if (props.Result === 'oom-kill') break
          const state = props.ActiveState
          if (state !== 'active' && state !== 'deactivating') break
          await deps.sleep(delayMs)
          props = await deps.queryUnit(unitName)
        }

        const unitResult = props?.Result
        const oomKilled = unitResult === 'oom-kill'
        const memoryPeakBytes = parseMemoryPeakBytes(props?.MemoryPeak)

        if (oomKilled || props?.ActiveState === 'failed') {
          deps.resetFailedUnit(unitName)
        }

        return {
          oomKilled,
          ...(unitResult !== undefined && { unitResult }),
          ...(memoryPeakBytes !== undefined && { memoryPeakBytes }),
          memoryLimitBytes,
          unitName
        }
      }

      const scope: AgentScopeHandle = {
        unitName,
        memoryLimitBytes,
        role: req.role,
        ...(req.sessionKey !== undefined && { sessionKey: req.sessionKey }),
        inspectExit(exit?: AgentScopeExitHint): Promise<AgentOomResult> {
          if (!cachedInspection) cachedInspection = inspectOnce(exit)
          return cachedInspection
        }
      }

      return {
        command: 'systemd-run',
        args: systemdArgs,
        scope
      }
    },

    recordOom(details: AgentOomRecord): void {
      deps.recordDiagnostic({
        level: 'error',
        tag: 'process:agent-oom-kill',
        msg: 'Agent CLI scope exceeded memory limit and was OOM-killed',
        data: {
          role: details.role,
          ...(details.conversationId !== undefined && {
            conversationId: details.conversationId
          }),
          unitName: details.unitName,
          memoryLimitBytes: details.memoryLimitBytes,
          ...(details.memoryPeakBytes !== undefined && {
            memoryPeakBytes: details.memoryPeakBytes
          })
        }
      })
    }
  }
}

function readMemoryLimitSetting(): AgentMemoryLimit | string {
  try {
    // Lazy require so Electron-free vitest suites don't pull in Electron via SettingsService.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { settingsService } = require('../services/SettingsService') as {
      settingsService?: { get?: (key: 'agents.memoryLimit') => AgentMemoryLimit }
    }
    return settingsService?.get?.('agents.memoryLimit') ?? 'auto'
  } catch {
    // settings unavailable outside Electron main: keep the documented default
    return 'auto'
  }
}

function recordMainDiagnostic(entry: ContainmentDiagnosticEntry): void {
  try {
    // Lazy require so Electron-free unit tests never import Electron via mainDiagnostics.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getDiagnosticsLog } = require('../diagnostics/mainDiagnostics') as {
      getDiagnosticsLog?: () => {
        record: (rec: {
          src: 'main'
          level: 'warn' | 'error'
          tag: string
          msg: string
          data?: Record<string, unknown>
        }) => void
      }
    }
    getDiagnosticsLog?.().record({
      src: 'main',
      level: entry.level,
      tag: entry.tag,
      msg: entry.msg,
      data: entry.data
    })
  } catch {
    // diagnostics log unavailable outside Electron main
  }
}

let defaultInstance: AgentContainment | null = null
let testOverride: AgentContainment | null = null

function sharedAgentContainment(): AgentContainment {
  if (testOverride) return testOverride
  if (!defaultInstance) {
    defaultInstance = createAgentContainment({
      platform: process.platform,
      totalmem: () => os.totalmem(),
      pid: process.pid,
      getMemoryLimitSetting: () =>
        process.env.KLERON_AGENT_CONTAINMENT === 'off' ? 'off' : readMemoryLimitSetting(),
      probeSystemd: () => {
        // Unit tests mock `spawn` and assert on the raw CLI command/args; skip
        // live systemd wrapping under Vitest unless a test injects an override.
        if (process.env.VITEST) {
          return { ok: false, reason: 'disabled in test environment' }
        }
        return probeSystemdUserManager()
      },
      queryUnit: querySystemdUnit,
      resetFailedUnit: resetSystemdFailedUnit,
      warn: (message) => {
        if (!process.env.VITEST) console.warn(message)
      },
      recordDiagnostic: (entry) => {
        if (!process.env.VITEST) recordMainDiagnostic(entry)
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    })
  }
  return defaultInstance
}

/**
 * Wrap an agent CLI spawn in a memory-capped Linux systemd user scope when
 * available and enabled; otherwise return `target` unchanged with `scope: null`.
 */
export function wrapAgentSpawn(target: SpawnTarget, req: AgentContainmentRequest): ContainedSpawn {
  return sharedAgentContainment().wrap(target, req)
}

/** Record a structured `process:agent-oom-kill` diagnostics entry. */
export function recordAgentOom(details: AgentOomRecord): void {
  sharedAgentContainment().recordOom(details)
}

/** Test seam: replace or restore the singleton containment instance. */
export function setAgentContainmentForTests(instance: AgentContainment | null): void {
  testOverride = instance
}
