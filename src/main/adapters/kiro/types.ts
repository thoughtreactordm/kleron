/**
 * The narrow `_meta.kiro` envelopes Kleron reads or writes on top of standard ACP v1. The standard
 * schema comes from `@agentclientprotocol/sdk`; never copy it here. Shapes come from the Kiro
 * probe.
 */
import type { AcpPermissionMeta } from '../acp/permissions'

/** `initialize` → `agentCapabilities._meta.kiro`. Absent on the V2 engine. */
export interface KiroAgentCapabilitiesMeta {
  /** True on V3: replayed `session/load` updates carry `_meta.kiro.replay`. */
  replayMarking?: boolean
  extensionMethods?: string[]
}

/**
 * Initial values on `session/new` → `_meta.kiro`. V3 rejects the matching
 * launch flags, and silently ignores a plain `model` key.
 */
export interface KiroSessionNewMeta {
  modelId?: string
  modeId?: string
  effortLevel?: string
  /** Always sent: it pre-answers Kiro's `_kiro/terminal/shell_type` probe. */
  shellType: string
}

/** `session/update` → `update._meta.kiro`. */
export interface KiroUpdateMeta {
  /** Transcript replayed by `session/load`. Not the live `replayId` key. */
  replay?: boolean
  /** On `session_info_update`: `turn_start`, `turn_end`, `turn_completion`, … */
  kind?: string
}

/** `session_info_update` → `_meta.kiro` fields Kleron reads. */
export interface KiroInfoMeta extends KiroUpdateMeta {
  /** On `context_usage`: percent of the model's context window in use (0–100). */
  contextUsage?: { usagePercentage?: number }
  /** On `turn_completion`: what the turn billed. Aborted turns still bill. */
  promptTurnSummaries?: Array<{ unit?: string; unitPlural?: string; usage?: number }>
}

/** `tool_call` / `tool_call_update` → `_meta.kiro`. */
export interface KiroToolMeta {
  /** Set on MCP tool calls; the title is then `@<serverName>/<tool>`. */
  serverName?: string
}

/**
 * `_meta.kiro` on a `session/request_permission`, read as the shared {@link AcpPermissionMeta}:
 * untrusted display hints. Only `command` (the exact string `terminal/create` will carry) is read
 * for anything but display; `mcpTool` identifies a call to Kleron's own server.
 */
export interface KiroPermissionMeta extends AcpPermissionMeta {
  toolId?: string
}

/** `_kiro/mcp/status` params: one entry per server the session declared. */
export interface KiroMcpStatusParams {
  sessionId?: string
  servers?: Array<{
    name?: string
    /** `connecting`, `connected` or `failed`. */
    status?: string
    /** On `failed`, e.g. `fetch failed`. May quote the server URL. */
    errorMessage?: string
    tools?: unknown[]
  }>
}

/** Read `_meta.kiro` off any ACP object without trusting its shape. */
export function kiroMeta<T>(value: unknown): Partial<T> | undefined {
  const meta = (value as { _meta?: { kiro?: unknown } } | null | undefined)?._meta?.kiro
  return meta && typeof meta === 'object' ? (meta as Partial<T>) : undefined
}
