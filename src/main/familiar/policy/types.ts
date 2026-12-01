// familiar/policy/types.ts — the shapes the tool-call classifier works over
// (spec-familiar §6, D13): each brand's call normalized into one `PolicyCall`,
// classified into parts. Electron-free, like the rest of this module.

import type { AgentBrand } from '../../../shared/adapters/types'
import type { ActionClass, GitGrantAction } from '../../../shared/familiar/tiers'

// The vocabulary the squad and the renderer share lives in shared/familiar.
export type { ActionClass, PolicyTier, TierOverrides } from '../../../shared/familiar/tiers'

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
  /** The run's own scratch folder under the system temp dir; a write there counts as the worktree's. */
  scratchRoot?: string
  /** Root of the project's main checkout. */
  mainRoot: string
  /** Branch checked out in the worktree, so `gh pr create` without `--head` can be matched. */
  worktreeBranch?: string
}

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
