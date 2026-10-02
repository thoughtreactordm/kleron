/**
 * Brand-agnostic permission contract shared by main, preload and renderer.
 *
 * Claude's control protocol is a binary allow/deny. ACP agents (Kiro) instead
 * send an authoritative option list and expect the chosen `optionId` back, so
 * both shapes ride the same `agent:permission-request` →
 * `claudeStream:respondToPermission` round trip: the option fields are
 * optional, and a session that doesn't speak options ignores them.
 */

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
