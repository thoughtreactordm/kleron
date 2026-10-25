// familiar/policy/types.ts — the shapes PolicyGate decides over (spec-familiar
// §5.7, §6, D13, D14). Every brand's interception point (hook, ACP request,
// HTTP runTool) maps its payload into one `PolicyCall` and gets a
// `PolicyDecision` back. Electron-free, like the rest of this module.

import type { AgentBrand } from '../../../shared/adapters/types'

/**
 * The §6 action classes, plus `unknown` for a tool the classifier cannot name
 * (an unknown MCP tool, a new connector tool). `unknown` is always `ask`.
 */
export type ActionClass =
  | 'read'
  | 'worktree-write'
  | 'run-checks'
  | 'shell-other'
  | 'pm-write'
  | 'draft'
  | 'push'
  | 'open-pr'
  | 'comment'
  | 'merge'
  | 'send'
  | 'spend-over'
  | 'card-done'
  | 'config'
  | 'money'
  | 'unknown'

/** §6 tiers. `auto-report` is the spec's `auto + report`. */
export type PolicyTier = 'auto' | 'auto-report' | 'ask' | 'never'

/** A mandate's per-class tier override. The hard-coded `never` set ignores it. */
export type TierOverrides = Partial<Record<ActionClass, PolicyTier>>

/** One tool call, normalized from whichever brand made it. */
export interface PolicyCall {
  brand: AgentBrand
  /** The tool name as the brand reported it (`Bash`, `apply_patch`, `mcp__kleron__kleron_wiki_read`). */
  tool: string
  /** The tool's input as the brand reported it. */
  input: unknown
  /** MCP server identity, when the brand reports one apart from the name (Kiro, Claude's `mcp_server`). */
  mcp?: { server: string; tool: string }
  /** Directory the call runs in. Relative paths in the input resolve against it. */
  cwd: string
  /** Root of the Familiar worktree for this run. */
  worktreeRoot: string
  /** Root of the project's main checkout. */
  mainRoot: string
  /** Branch checked out in the worktree, so `gh pr create` without `--head` can be matched. */
  worktreeBranch?: string
}

/** Outward git/GitHub actions that grants match on target and remote (D13). */
export type GitGrantAction = 'push' | 'open-pr' | 'merge' | 'comment'

/** What one git/gh command would do to a remote, as far as the grant cares. */
export interface GitAction {
  action: GitGrantAction
  /** Branch (push, open-pr) or PR number (merge, comment). Undefined when the command leaves it implicit. */
  target?: string
  /** Remote (`git push`) or `--repo` (gh). Undefined when the command leaves it implicit. */
  remote?: string
  /** Flags or refspecs no grant can cover (`--force`, `--admin`, a push to another ref). */
  forbidden?: string
}

/** One classified piece of a call. A chained shell command yields one per segment. */
export interface ClassifiedPart {
  class: ActionClass
  /** Short human description, used in reasons (`git push origin familiar/x`). */
  detail: string
  git?: GitAction
}

/** What approving a queued call would mint (a grant without its id). */
export type GrantSpec =
  | { kind: 'git'; action: GitGrantAction; target: string; remote: string }
  | { kind: 'payload'; action: ActionClass; tool: string; payloadHash: string }

/** A one-shot grant: passes exactly one matching call (D13). */
export type PolicyGrant = GrantSpec & { id: string }

/** The approval a `deny-queue` decision asks the approvals layer to store. */
export interface ApprovalRequest {
  action: ActionClass
  brand: AgentBrand
  tool: string
  /** What the agent tried, for the inbox (`git push origin familiar/x`). */
  summary: string
  /** The grant an approval mints. */
  grant: GrantSpec
}

interface DecisionBase {
  /** The strictest class in the call. */
  actionClass: ActionClass
  /** Shown to the model by the brand adapter. */
  reason: string
}

export type PolicyDecision =
  | (DecisionBase & { kind: 'allow'; grantIds: string[] })
  | (DecisionBase & { kind: 'allow-report'; grantIds: string[] })
  | (DecisionBase & { kind: 'deny-queue'; approval: ApprovalRequest })
  | (DecisionBase & { kind: 'deny' })
