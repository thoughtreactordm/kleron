/**
 * The narrow `_meta.kiro` envelopes Kleron reads or writes on top of standard
 * ACP v1. The standard schema itself comes from `@agentclientprotocol/sdk`;
 * never copy it here. Shapes are from the WS28-1 probe (see the
 * `kiro-cli-acp-integration` spec, "Probe findings").
 */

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

/** `session_info_update` → `_meta.kiro` fields WS28-5 reads. */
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
 * `_meta.kiro` on a `session/request_permission` (WS28-1 "Permissions").
 * Untrusted display hints: only `command` is read for anything but display,
 * and it can only narrow what runs (an approval binds to that exact string).
 * The one exception is `mcpTool`, which identifies a call to Kleron's own MCP
 * server (see `isKleronMcpCall` in `permissions.ts`).
 */
export interface KiroPermissionMeta {
  toolId?: string
  /** Set on shell requests: the exact string `terminal/create` will carry. */
  command?: string
  consent?: { capability?: string }
  /** Set on MCP calls: the server and tool as Kiro resolved them. */
  mcpTool?: { identity?: { serverName?: string; toolName?: string } }
  /** `turn_approval` on the "Review changes" step `autopilot: off` adds. */
  type?: string
  /** On a turn approval: the files the turn changed. */
  files?: Array<{ path?: string }>
}

/** `_kiro/mcp/status` params (WS28-1 "MCP"): one entry per server the session declared. */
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
