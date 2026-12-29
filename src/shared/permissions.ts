/**
 * Shared by main, preload and renderer. Claude's control protocol is a binary allow or deny; ACP
 * agents (Kiro) send an authoritative option list and expect the chosen `optionId` back. Both ride
 * one round trip, and sessions that don't speak options ignore the option fields.
 */

import type { AgentBrand } from './adapters/types'
import type { PermissionRequest } from './streamEvents'

export type PermissionOptionKind = 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'

/** One agent-supplied choice on a permission request (ACP `PermissionOption`). */
export interface PermissionOption {
  optionId: string
  name: string
  kind: PermissionOptionKind
}

/**
 * `allow` runs the tool; `updatedInput` overrides its input (how AskUserQuestion answers arrive).
 * `deny` blocks it, and `interrupt: true` also halts the turn. A `deny` with no `optionId` means
 * no reject option was offered; option-list sessions treat it as a cancellation.
 */
export interface PermissionDecision {
  requestId: string
  behavior: 'allow' | 'deny'
  updatedInput?: Record<string, unknown>
  message?: string
  interrupt?: boolean
  optionId?: string
}

/** Marks a request that main's interaction broker raised, not the agent CLI itself. */
export const KLERON_MCP_REQUEST_PREFIX = 'kleron-mcp:'

/**
 * How a decision landed: in-band, too late (`resume`: the agent's tool call had
 * already returned, so the decision must be replayed as a user turn), or not at
 * all (`lost`: the session is gone or the IPC failed).
 */
export type PermissionDelivery = 'delivered' | 'resume' | 'lost'

export function optionBehavior(kind: PermissionOptionKind): PermissionDecision['behavior'] {
  return kind === 'allow_once' || kind === 'allow_always' ? 'allow' : 'deny'
}

/**
 * The once-option matching a behavior, for decisions made without the card
 * (Auto mode, keyboard shortcuts). Undefined when the agent offered none.
 */
export function defaultOptionId(
  options: PermissionOption[] | undefined,
  behavior: PermissionDecision['behavior']
): string | undefined {
  const kind: PermissionOptionKind = behavior === 'allow' ? 'allow_once' : 'reject_once'
  return options?.find((o) => o.kind === kind)?.optionId
}

/** Permission modes the Claude CLI accepts via a `set_permission_mode` control request. */
export type ClaudePermissionMode = 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'

/**
 * Modes in which the agent runs tools without asking the host. A session with a
 * `PermissionHandler` never enters one: the handler would stop seeing calls, which is a silent
 * raise.
 */
export function modeSkipsHost(mode: ClaudePermissionMode): boolean {
  return mode === 'bypassPermissions' || mode === 'acceptEdits'
}

export interface PermissionHandlerRequest {
  conversationId: string
  request: PermissionRequest
  /** Aborted when the session ends while the handler is still deciding. */
  signal: AbortSignal
}

/**
 * Answers a session's permission requests main-side instead of the renderer's card (Familiar's
 * PolicyGate). The session owns `requestId`: whatever the handler echoes is overwritten. A throw
 * or rejection is answered as a deny.
 */
export type PermissionHandler = (req: PermissionHandlerRequest) => Promise<PermissionDecision>

/**
 * One tool call as a brand's interception point reports it, for a `ToolGate`. The hook codecs,
 * Kiro's ACP permission request and the HTTP-agentic `runTool` each map their payload into this
 * shape.
 */
export interface ToolGateCall {
  /** Tool name as the brand reports it (`Bash`, `apply_patch`, `mcp__kleron__kleron_wiki_read`). */
  tool: string
  input: unknown
  /** MCP server identity, when the brand reports one apart from the name. */
  mcp?: { server: string; tool: string }
  /** Directory the call runs in, when the brand reports one. */
  cwd?: string
  /** The brand's own id for this call. Hook payloads, Claude's `can_use_tool` and Kiro carry one. */
  toolUseId?: string
  /** The CLI session the call belongs to, when the payload names it (agy's `conversationId`, the ACP `sessionId`). */
  sessionId?: string
}

/** A gate's answer. `reason` is shown to the model on a deny. */
export interface ToolGateVerdict {
  allow: boolean
  reason: string
}

/**
 * Decides every tool call of a gated run before it runs, unlike a `PermissionHandler`, which only
 * sees what the CLI asks about. Hooks on Claude, Codex and Cursor, the ACP permission request on
 * Kiro and `runTool` on HTTP brands feed it. Main-process only.
 */
export interface ToolGate {
  /**
   * Decide one call. A second call of the same tool with a `toolUseId` already
   * decided returns the first verdict, so Cursor's paired hooks and Claude's
   * `can_use_tool` backup never decide (or spend a grant) twice.
   */
  decide(call: ToolGateCall): ToolGateVerdict
  /**
   * Whether a gate decision covers a tool the run's stream reports as having run (its
   * `agent:tool-result` call id, and the tool's name when the stream gives one). False means the
   * hook never fired, which is fail-open: the run must be killed.
   */
  covers(callId: string | undefined, tool?: string): boolean
}

/**
 * Brands whose sessions accept a `ToolGate`. Antigravity's `agy acp` PreToolUse hook holds every
 * call, writes included. Its session refuses a gate on the Google subscription, whose terms don't
 * allow unattended work.
 */
export const TOOL_GATE_BRANDS: ReadonlySet<AgentBrand> = new Set<AgentBrand>([
  'claude',
  'openai',
  'cursor',
  'kiro',
  'antigravity',
  'ollama',
  'openrouter',
  'vercel-gateway',
  'kimi'
])
