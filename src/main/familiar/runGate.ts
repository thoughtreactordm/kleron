// familiar/runGate.ts — a Familiar run's PolicyGate as the `ToolGate` its
// session routes every tool call through (WS31-9, spec-familiar §5.7, §14.1).
//
// Each brand's interception point (hook codec, Kiro's ACP request, HTTP
// `runTool`) reports a `ToolGateCall`. This adds the run's roots to make a
// `PolicyCall`, decides it, and tells the model the reason on a deny. Queued
// approvals reach the caller through `onDecision`; the approvals layer stores
// them. Electron-free.

import type { AgentBrand } from '../../shared/adapters/types'
import type { ToolGate, ToolGateCall } from '../../shared/permissions'
import { createToolGate, ledgerFor } from '../services/toolGate'
import type { PolicyGate } from './policy/gate'
import type { PolicyCall, PolicyDecision } from './policy/types'

export interface FamiliarRunGateOptions {
  brand: AgentBrand
  policy: PolicyGate
  /** Root of the run's Familiar worktree; also the cwd of a call that reports none. */
  worktreeRoot: string
  /** The run's scratch folder: its writes count as the worktree's. */
  scratchRoot?: string
  /** Root of the project's main checkout. */
  mainRoot: string
  worktreeBranch?: string
  /**
   * Every decision, in order: the audit log and the approvals queue hang off
   * this. A returned string replaces the reason the model sees (the queued
   * approval's id).
   */
  onDecision?(call: PolicyCall, decision: PolicyDecision, toolUseId?: string): string | void
}

/** The `PolicyCall` for one brand-reported call. */
export function toPolicyCall(call: ToolGateCall, opts: FamiliarRunGateOptions): PolicyCall {
  return {
    brand: opts.brand,
    tool: call.tool,
    input: call.input,
    ...(call.mcp && { mcp: call.mcp }),
    cwd: call.cwd || opts.worktreeRoot,
    worktreeRoot: opts.worktreeRoot,
    ...(opts.scratchRoot && { scratchRoot: opts.scratchRoot }),
    mainRoot: opts.mainRoot,
    ...(opts.worktreeBranch && { worktreeBranch: opts.worktreeBranch })
  }
}

/**
 * The run's tool gate. `allow` and `allow-report` let the call run; `deny`
 * and `deny-queue` refuse it with the gate's reason, which tells the model
 * whether an approval was queued.
 */
export function familiarToolGate(opts: FamiliarRunGateOptions): ToolGate {
  return createToolGate(
    (call) => {
      const policyCall = toPolicyCall(call, opts)
      const decision = opts.policy.decide(policyCall)
      let reason = decision.reason
      try {
        reason = opts.onDecision?.(policyCall, decision, call.toolUseId) || reason
      } catch (err) {
        // A listener failure must not turn a deny into a crash, or an allow into a deny.
        console.warn('[familiar-gate] onDecision failed', err)
      }
      const allow = decision.kind === 'allow' || decision.kind === 'allow-report'
      return { allow, reason }
    },
    ledgerFor(opts.brand),
    opts.brand
  )
}
