// familiar/policy/gate.ts — PolicyGate: classify a call, look up each part's
// tier, check `ask` parts against one-shot grants, and return one decision
// (spec-familiar §5.7, §6, D13, D14).
//
// Parts combine strictest-first: any `deny` denies the call, then any part
// still waiting on approval queues it, then any `auto + report` part reports.
// Grants are spent only when the whole call is allowed, and each grant covers
// one part, so `git push … && git push …` needs two.

import { createHash } from 'node:crypto'
import { classify, clip, type ClassifyOptions } from './classify'
import { stricter, tierFor } from '../../../shared/familiar/tiers'
import type {
  ActionClass,
  ApprovalRequest,
  ClassifiedPart,
  PolicyCall,
  PolicyDecision,
  PolicyGrant,
  PolicyTier,
  TierOverrides
} from './types'

export interface PolicyGateOptions extends ClassifyOptions {
  /** The run scope's tier overrides. The hard-coded `never` set ignores them. */
  overrides?: TierOverrides
  /** The run's own tier layer (`UPKEEP_RUN_TIERS`), ahead of `overrides`. */
  runTiers?: TierOverrides
}

/** The hash a payload grant matches (connector sends, `shell-other`, writes outside the worktree). */
export function payloadHash(payload: string): string {
  return createHash('sha256').update(payload).digest('hex')
}

/**
 * Decide `call` against `grants` without spending any. Pure: the caller (or
 * `PolicyGate`) removes `grantIds` from its store when the call is allowed.
 */
export function evaluate(
  call: PolicyCall,
  grants: readonly PolicyGrant[],
  opts: PolicyGateOptions = {}
): PolicyDecision {
  const { parts, payload } = classify(call, opts)
  const hash = payloadHash(payload)
  const used: string[] = []
  let strictest: { part: ClassifiedPart; tier: PolicyTier } | undefined
  let denied: { part: ClassifiedPart; reason: string } | undefined
  let queued: { part: ClassifiedPart; approval: ApprovalRequest } | undefined
  let reported: ClassifiedPart | undefined

  for (const part of parts) {
    const tier = tierFor(part.class, opts.overrides, opts.runTiers)
    if (!strictest || stricter(tier, strictest.tier)) strictest = { part, tier }
    const git = part.git
    if (git?.forbidden) {
      denied ??= {
        part,
        reason: `Denied: ${part.detail} uses ${git.forbidden}, which no approval can allow.`
      }
    } else if (tier === 'never') {
      denied ??= { part, reason: neverReason(part) }
    } else if (tier === 'auto-report') {
      reported ??= part
    } else if (tier === 'ask') {
      const grant = grants.find(
        (g) => !used.includes(g.id) && grantMatches(g, part, call.tool, hash)
      )
      if (grant) used.push(grant.id)
      else if (git && (!git.target || (git.action === 'push' && !git.remote))) {
        denied ??= { part, reason: implicitReason(part) }
      } else {
        queued ??= {
          part,
          approval: {
            action: part.class,
            brand: call.brand,
            tool: call.tool,
            summary: git ? part.detail : clip(`${call.tool} ${payload}`),
            grant:
              git && git.target
                ? { kind: 'git', action: git.action, target: git.target, remote: git.remote ?? '' }
                : { kind: 'payload', action: part.class, tool: call.tool, payloadHash: hash }
          }
        }
      }
    }
  }

  if (denied) {
    return {
      kind: 'deny',
      actionClass: denied.part.class,
      reason: denied.reason,
      payloadHash: hash
    }
  }
  if (queued) {
    return {
      kind: 'deny-queue',
      actionClass: queued.part.class,
      reason:
        `Not run: ${queued.part.detail} is "${queued.part.class}", which needs the owner's ` +
        'approval. It has been queued as an approval. Save a draft of what you meant to do ' +
        'and carry on with other work; once it is approved you can retry it exactly once.',
      approval: queued.approval,
      payloadHash: hash
    }
  }
  const actionClass: ActionClass = strictest?.part.class ?? 'read'
  if (reported) {
    return {
      kind: 'allow-report',
      actionClass,
      reason: `Allowed (${reported.class}); the owner will see it in their inbox.`,
      grantIds: used,
      payloadHash: hash
    }
  }
  return {
    kind: 'allow',
    actionClass,
    reason: used.length ? 'Allowed under an approved one-shot grant.' : `Allowed (${actionClass}).`,
    grantIds: used,
    payloadHash: hash
  }
}

/**
 * Git grants match on action, branch or PR number, and remote (D13). `git
 * push` must name its remote; gh acts on the repo's default unless `--repo`
 * says otherwise, so an unnamed repo matches. Every other grant matches the
 * tool and the exact payload, and covers any non-git part of that call.
 */
function grantMatches(
  grant: PolicyGrant,
  part: ClassifiedPart,
  tool: string,
  hash: string
): boolean {
  const git = part.git
  if (grant.kind === 'git') {
    if (!git || git.action !== grant.action || git.target !== grant.target) return false
    return git.remote === undefined ? git.action !== 'push' : git.remote === grant.remote
  }
  return !git && grant.tool === tool && grant.payloadHash === hash
}

function neverReason(part: ClassifiedPart): string {
  const base = `Denied: ${part.detail} is "${part.class}", which a Familiar is never allowed to do.`
  return part.class === 'card-done'
    ? `${base} Move the card to in-review and let the owner mark it Done.`
    : base
}

function implicitReason(part: ClassifiedPart): string {
  const fix: Record<string, string> = {
    push: 'Name both, as `git push <remote> <branch>`.',
    'open-pr': 'Pass the head branch with `--head <branch>`.',
    merge: 'Pass the PR number.',
    comment: 'Pass the PR number.'
  }
  return (
    `Denied: ${part.detail} leaves its target implicit, so no approval can match it. ` +
    (part.git ? fix[part.git.action] : '')
  )
}

/**
 * A gate with an in-memory grant store: `decide` spends the grants an allowed
 * call used, so each passes once. Approval storage (and minting grants from
 * approvals) lives in the approvals layer, which feeds `addGrant`.
 */
export class PolicyGate {
  private grants: PolicyGrant[] = []

  constructor(private readonly opts: PolicyGateOptions = {}) {}

  addGrant(grant: PolicyGrant): void {
    this.grants.push(grant)
  }

  get pendingGrants(): readonly PolicyGrant[] {
    return this.grants
  }

  decide(call: PolicyCall): PolicyDecision {
    const decision = evaluate(call, this.grants, this.opts)
    if (decision.kind === 'allow' || decision.kind === 'allow-report') {
      const spent = new Set(decision.grantIds)
      this.grants = this.grants.filter((g) => !spent.has(g.id))
    }
    return decision
  }
}
