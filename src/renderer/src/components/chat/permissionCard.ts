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

/** A `kleron_model_write` approval, as its card shows it (WS3-17). */
export interface ModelWritePreview {
  /** `<type>/<id>`. */
  ref: string
  title: string
  typeLabel: string
  create: boolean
  changes: { field: string; before?: unknown; after?: unknown }[]
}

/**
 * The record and field changes of a `kleron_model_write` approval, or null for
 * any other tool or an input that isn't shaped like one (the card then falls
 * back to the raw input).
 */
export function modelWritePreview(req: PermissionRequest): ModelWritePreview | null {
  if (req.toolName !== 'kleron_model_write') return null
  const { ref, title, typeLabel, create, changes } = req.toolInput
  if (typeof ref !== 'string' || !Array.isArray(changes)) return null
  const rows = changes.filter(
    (c): c is ModelWritePreview['changes'][number] =>
      !!c && typeof c === 'object' && typeof (c as { field?: unknown }).field === 'string'
  )
  return {
    ref,
    title: typeof title === 'string' && title ? title : ref,
    typeLabel: typeof typeLabel === 'string' ? typeLabel : ref.split('/')[0],
    create: create === true,
    changes: rows
  }
}
