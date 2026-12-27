/**
 * The one confinement check for ACP sessions, shared by the permission bridge and Kiro's fs and
 * terminal handlers. Paths must be absolute and inside a root on their real path, so a symlink
 * pointing out is refused. Shell commands are confined by cwd only.
 */
import path from 'node:path'
import { isRealPathWithinRoot } from '../../util/pathConfinement'

export type AcpExecution =
  { kind: 'read' | 'write'; path: string } | { kind: 'shell'; command: string; cwd?: string | null }

export type AcpExecutionDecision =
  | { allow: true; /** The normalized absolute path (fs) or cwd (shell). */ path: string }
  | { allow: false; reason: string }

/** The conversation cwd first, then the extra roots; absolute and de-duplicated. */
export function acpAllowedRoots(
  cwd: string,
  additionalDirectories: readonly string[] = []
): string[] {
  const roots: string[] = []
  for (const dir of [cwd, ...additionalDirectories]) {
    if (!dir || !path.isAbsolute(dir)) continue
    const resolved = path.resolve(dir)
    if (!roots.includes(resolved)) roots.push(resolved)
  }
  return roots
}

function describeRoots(roots: readonly string[]): string {
  return roots.length === 1 ? roots[0] : roots.join(', ')
}

/** Resolve an absolute path and confirm it is inside a root, symlinks followed. */
function confine(
  raw: string,
  roots: readonly string[],
  what: string,
  agent: string
): AcpExecutionDecision {
  if (raw.includes('\0'))
    return { allow: false, reason: `Refused: the ${what} contains a NUL byte.` }
  if (!path.isAbsolute(raw)) {
    return {
      allow: false,
      reason: `Refused: the ${what} ${JSON.stringify(raw)} is not an absolute path.`
    }
  }
  const resolved = path.resolve(raw)
  if (roots.some((root) => isRealPathWithinRoot(root, resolved)))
    return { allow: true, path: resolved }
  return {
    allow: false,
    reason:
      `Refused: ${resolved} is outside this chat's workspace (${describeRoots(roots)}). ` +
      `Kleron only lets ${agent} read, write and run commands inside the workspace. ` +
      'Pin the file in chat, copy it into the workspace, or add its folder to the workspace to grant access.'
  }
}

/**
 * Decide one file or shell operation against the session's roots. A shell decision covers the cwd
 * only: approving the command is the permission card's job, and this runs before the user has
 * answered it. `agent` names the agent in refusals.
 */
export function evaluateAcpExecution(
  op: AcpExecution,
  roots: readonly string[],
  agent: string
): AcpExecutionDecision {
  if (!roots.length)
    return { allow: false, reason: `Refused: this ${agent} session has no workspace root.` }
  if (op.kind !== 'shell') return confine(op.path, roots, 'path', agent)
  if (!op.command.trim()) return { allow: false, reason: 'Refused: empty command.' }
  if (op.command.includes('\0'))
    return { allow: false, reason: 'Refused: the command contains a NUL byte.' }
  return confine(op.cwd || roots[0], roots, 'working directory', agent)
}
