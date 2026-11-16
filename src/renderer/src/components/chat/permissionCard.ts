import type { PermissionRequest } from '@shared/streamEvents'
import type { PermissionOption } from '@shared/permissions'

/** What the generic gated-tool card offers for a request. */
export type PermissionCardActions =
  /** Claude's allow / always allow / deny row — no agent-supplied options. */
  | { kind: 'legacy' }
  /** Kleron's policy refused it: shown as denied, with only a dismiss. */
  | { kind: 'policyDenied'; reason: string }
  /**
   * Exactly the agent's once-options, in its order. `cancel` adds a deny with
   * no optionId when the agent offered no reject_once, so the card can always
   * be answered without synthesizing an option.
   */
  | { kind: 'options'; options: PermissionOption[]; cancel: boolean }

/**
 * The user turn that replays a gated-tool decision the agent stopped waiting
 * for. A late allow cannot run the tool (the call it would have unblocked
 * already returned), so the agent is told to reissue it. A late deny still
 * needs saying, or the agent is left waiting on a card that quietly went away.
 */
export function toolResumeText(toolName: string, allow: boolean): string {
  return allow
    ? `Approved \`${toolName}\` — your tool call had already returned by then, so run it again.`
    : `Denied \`${toolName}\` — do not retry it. Continue without it or tell me what you need.`
}

export function permissionCardActions(req: PermissionRequest): PermissionCardActions {
  if (req.policyDenied) return { kind: 'policyDenied', reason: req.policyDenied.reason }
  if (!req.options) return { kind: 'legacy' }
  // Persistent consent (`*_always`) is deferred, so only once-options show.
  const options = req.options.filter((o) => o.kind === 'allow_once' || o.kind === 'reject_once')
  return { kind: 'options', options, cancel: !options.some((o) => o.kind === 'reject_once') }
}
