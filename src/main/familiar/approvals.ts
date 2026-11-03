// familiar/approvals.ts — turn an ask into a pending `approvals` row (spec-familiar
// §5.6 step 4, §5.7, D13, D14). Two sources share it: `kleron_familiar_request`,
// where the agent names the action and payload up front, and a PolicyGate
// `deny-queue` decision on a tool call the run made. Deciding, expiring and
// minting grants from approvals is the approvals layer's (WS31-11).
// Electron-free.

import type { AgentBrand } from '../../shared/adapters/types'
import type {
  ActionClass,
  Approval,
  ApprovalRequest,
  FamiliarRequestAction,
  GitGrantAction,
  GrantSpec
} from '../../shared/familiar/types'
import { payloadHash } from './policy/gate'
import { stableJson } from './policy/classify'
import type { FamiliarStore } from './store'

/** What the agent passes to `kleron_familiar_request`. */
export interface FamiliarRequestInput {
  action: FamiliarRequestAction
  /** Git: the branch (push, open_pr) or PR number (merge, comment). */
  target?: string
  /** Git: the remote (`origin`) for a push, or the `--repo` for gh. */
  remote?: string
  /** Non-git: the tool the call will use. */
  tool?: string
  /** Non-git: the call's exact input, or the command string for a shell tool. */
  input?: unknown
  /** One line for the inbox: what you want to do. */
  summary: string
  /** Why: the goal it serves and what was checked first. Required; blank fails. */
  why: string
  /** What changes for the owner if it goes ahead. */
  impact?: string
}

/** What a request without a why is told, so the retry includes one. */
export const WHY_REQUIRED =
  '"why" is required: in a sentence or two, say which goal this action serves and what you ' +
  'checked first (e.g. tests and lint pass, the branch is up to date). Call again with it.'

const GIT_ACTIONS: Partial<Record<FamiliarRequestAction, GitGrantAction>> = {
  push: 'push',
  open_pr: 'open-pr',
  merge: 'merge',
  comment: 'comment'
}

const ACTION_CLASS: Record<FamiliarRequestAction, ActionClass> = {
  push: 'push',
  open_pr: 'open-pr',
  merge: 'merge',
  comment: 'comment',
  send_email: 'send',
  calendar: 'send',
  notion_write: 'send',
  spend: 'spend-over'
}

/** A request the gate could never match, with what to fix. */
export class FamiliarRequestError extends Error {}

/**
 * The approval a request asks for, and the payload hash its grant matches.
 * Git grants match on action, target and remote (D13). Every other grant
 * matches the tool and the hash the gate computes for that call: the command
 * for a shell tool, stable JSON of the input otherwise.
 */
export function approvalForRequest(
  req: FamiliarRequestInput,
  brand: AgentBrand
): { request: ApprovalRequest; payloadHash: string } {
  const action = ACTION_CLASS[req.action]
  const summary = req.summary.trim() || req.action
  const why = req.why?.trim()
  if (!why) throw new FamiliarRequestError(WHY_REQUIRED)
  const impact = req.impact?.trim()
  const explained = { why, ...(impact && { impact }) }
  const git = GIT_ACTIONS[req.action]
  const target = req.target?.trim()
  // A ticket comment goes through a connector tool, not gh: no target, a tool instead.
  if (git && (target || req.action !== 'comment' || !req.tool)) {
    if (!target) {
      throw new FamiliarRequestError(
        `"${req.action}" needs a target: the ${git === 'merge' || git === 'comment' ? 'PR number' : 'branch'}.`
      )
    }
    const remote = req.remote?.trim() ?? ''
    if (git === 'push' && !remote) {
      throw new FamiliarRequestError('"push" needs the remote, e.g. "origin".')
    }
    const grant: GrantSpec = { kind: 'git', action: git, target, remote }
    return {
      request: { action, brand, tool: req.tool?.trim() || 'git', summary, ...explained, grant },
      payloadHash: payloadHash(stableJson({ action: git, target, remote }))
    }
  }
  const tool = req.tool?.trim()
  if (!tool || req.input === undefined) {
    throw new FamiliarRequestError(
      `"${req.action}" needs the tool you will call and its exact input, so the approval can match that call.`
    )
  }
  const hash = payloadHash(typeof req.input === 'string' ? req.input : stableJson(req.input))
  return {
    request: {
      action,
      brand,
      tool,
      summary,
      ...explained,
      grant: { kind: 'payload', action, tool, payloadHash: hash }
    },
    payloadHash: hash
  }
}

/**
 * Store `request` as a pending approval for `runId`, or return the pending one
 * that already asks for the same grant, so a retried call doesn't queue twice.
 * A request with a why explains the one already queued (a gate-raised approval
 * starts without one); `explained` says it did.
 */
export function queueApproval(
  store: FamiliarStore,
  args: {
    id: string
    runId: string
    request: ApprovalRequest
    payload: unknown
    payloadHash: string
    now: number
  }
): Approval & { explained?: boolean } {
  const grantKey = stableJson(args.request.grant)
  const existing = store
    .listApprovals({ runId: args.runId, status: 'pending' })
    .find((a) => stableJson(a.grant) === grantKey)
  if (existing) {
    const { why, impact } = args.request
    const changed = !!why && (why !== existing.why || (!!impact && impact !== existing.impact))
    if (!changed || !store.explainApproval(existing.id, why, impact)) return existing
    return { ...(store.getApproval(existing.id) ?? existing), explained: true }
  }
  const approval: Approval = {
    ...args.request,
    id: args.id,
    runId: args.runId,
    payload: args.payload,
    payloadHash: args.payloadHash,
    status: 'pending',
    createdAt: args.now,
    decidedAt: null,
    deliveries: []
  }
  store.insertApproval(approval)
  return approval
}
