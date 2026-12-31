// Session-level system-prompt steers derived from Kleron's workspace, worktree, delegator and squad
// state.

import { squadSessionSteer } from '../familiar/squad/squadThreads'
import { currentDelegatorSteer } from '../services/delegate/sessionDelegatorSteer'
import { getWorkspaceSteer, workspaceOfLiveRoot } from '../services/projectState'
import { isIsolationWorktree } from '../util/resolveCwd'

/**
 * Set when a chat runs in a Kleron isolation worktree: its edits land in the project only when the
 * user applies them, so the agent must not claim they're already there.
 */
export function worktreeIsolationSteer(cwd: string | undefined): string | null {
  if (!isIsolationWorktree(cwd)) return null
  return (
    "You are working in an isolated git worktree, not in the user's project checkout. Your " +
    'changes stay here until the user reviews them and chooses Apply in Kleron, which stages ' +
    'them in the project. Never say your changes are already in the project, committed, or ' +
    'live. Say they are ready for the user to review and apply.'
  )
}

/**
 * Standing workspace-confinement guidance for ACP sessions where a rejected
 * permission ask ends the turn without carrying the policy reason back to
 * the agent. `roots` are the folders Kleron enforces for this session.
 */
export function workspaceBoundarySteer(roots: readonly string[]): string {
  const scope =
    roots.length > 1
      ? 'these workspace folders, and all of them are in bounds:\n' +
        `${roots.map((root) => `- ${root}`).join('\n')}\n`
      : 'the active workspace. '
  return (
    `Workspace boundary: Kleron confines file reads, edits, and shell commands to ${scope}` +
    'If you need a file outside the workspace, do not call a file tool on it — tell the user the exact path ' +
    'and suggest pinning it in chat or copying it into the workspace.'
  )
}

/**
 * What a session's system prompt carries from Kleron's own state: isolation worktree guidance,
 * multi-root workspace context, delegator steer, ACP workspace boundary, and squad steer.
 */
export function sessionSteer(
  cwd?: string,
  conversationId?: string,
  opts?: {
    projectRoot?: string
    includeDelegator?: boolean
    /** The folders the session may work in, its cwd first; more than one adds the workspace steer. */
    workspaceRoots?: readonly string[]
    /** Kleron enforces `workspaceRoots` on every tool call (ACP), so say so. */
    workspaceBoundary?: boolean
  }
): string | null {
  const roots = opts?.workspaceRoots
  return (
    [
      worktreeIsolationSteer(cwd),
      roots && roots.length > 1 ? getWorkspaceSteer(workspaceOfLiveRoot(roots[0])) : null,
      opts?.includeDelegator ? currentDelegatorSteer({ cwd, projectRoot: opts.projectRoot }) : null,
      roots && opts?.workspaceBoundary ? workspaceBoundarySteer(roots) : null,
      squadSessionSteer(conversationId)
    ]
      .filter(Boolean)
      .join('\n\n') || null
  )
}
