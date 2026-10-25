/**
 * Brand-agnostic permission contract shared by main, preload and renderer.
 *
 * Claude's control protocol is a binary allow/deny. ACP agents (Kiro) instead
 * send an authoritative option list and expect the chosen `optionId` back, so
 * both shapes ride the same `agent:permission-request` →
 * `claudeStream:respondToPermission` round trip: the option fields are
 * optional, and a session that doesn't speak options ignores them.
 */

import type { PermissionRequest } from './streamEvents'

export type PermissionOptionKind = 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'

/** One agent-supplied choice on a permission request (ACP `PermissionOption`). */
export interface PermissionOption {
  optionId: string
  name: string
  kind: PermissionOptionKind
}

/**
 * Host decision answering a permission request.
 *
 * - `allow` runs the tool. `updatedInput` overrides the tool's input — for
 *   AskUserQuestion this is how the user's selection is injected (an `answers`
 *   map keyed by question text → chosen label, plus optional `annotations`).
 * - `deny` blocks the tool. `message` is shown to the agent (e.g. plan-mode
 *   rejection feedback). `interrupt: true` also halts the current turn.
 * - `optionId` echoes the chosen agent-supplied option, when the request had
 *   `options`. A `deny` without one means no reject option was offered, and an
 *   option-list session treats it as a cancellation.
 */
export interface PermissionDecision {
  requestId: string
  behavior: 'allow' | 'deny'
  updatedInput?: Record<string, unknown>
  message?: string
  interrupt?: boolean
  optionId?: string
}

/** The behavior an option stands for. */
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
 * {@link PermissionHandler} never enters one: the handler would stop seeing
 * calls, which is a silent raise (spec-familiar D18).
 */
export function modeSkipsHost(mode: ClaudePermissionMode): boolean {
  return mode === 'bypassPermissions' || mode === 'acceptEdits'
}

/** One permission request, as a main-side {@link PermissionHandler} receives it. */
export interface PermissionHandlerRequest {
  conversationId: string
  request: PermissionRequest
  /** Aborted when the session ends while the handler is still deciding. */
  signal: AbortSignal
}

/**
 * Answers a session's permission requests main-side instead of the renderer's
 * card (Familiar's PolicyGate, WS31-8). The session owns `requestId`: whatever
 * the handler echoes is overwritten. A throw or rejection is answered as a deny.
 */
export type PermissionHandler = (req: PermissionHandlerRequest) => Promise<PermissionDecision>
