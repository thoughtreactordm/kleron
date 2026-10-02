/**
 * What a Kiro session may touch: the one execution-policy helper shared by the
 * client fs/terminal handlers (`clientTools.ts`, WS28-6) and the permission
 * bridge (WS28-7). Spec `kiro-cli-acp-integration`, "Client-vended filesystem
 * and terminal operations".
 *
 * - **Allowed roots** are the conversation's resolved cwd (a worktree included)
 *   plus any extra workspace root Kleron also sent Kiro as
 *   `additionalDirectories`. Nothing else, so Kiro is never handed a root it
 *   wasn't told about.
 * - **Paths** must be absolute and land inside a root on their *real* path:
 *   Kiro sends them un-normalized (`/ws/../outside.txt`), and a symlink inside a
 *   root that points out of it is an escape.
 * - **Shell** commands are not judged by content. Kiro chat is an interactive
 *   agent like Claude chat, so the delegate allowlist doesn't fit it. Instead a
 *   command runs only if the user approved that exact string in this session's
 *   permission prompt ({@link KiroApprovals}), in a cwd inside the roots.
 *
 * Pure apart from `realpath` lookups; electron-free so vitest reaches it.
 */
import path from 'node:path'
import type {
  EnvVariable,
  RequestPermissionRequest,
  RequestPermissionResponse
} from '@agentclientprotocol/sdk'
import { isRealPathWithinRoot } from '../../util/pathConfinement'
import { kiroMeta } from './types'

export type KiroExecution =
  | { kind: 'read' | 'write'; path: string }
  | { kind: 'shell'; command: string; cwd?: string | null }

export type KiroExecutionDecision =
  | { allow: true; /** The normalized absolute path (fs) or cwd (shell). */ path: string }
  | { allow: false; reason: string }

/** `_meta.kiro` on a `session/request_permission` (WS28-1 "Permissions"). */
interface KiroPermissionMeta {
  toolId?: string
  /** Set on shell requests: the exact string `terminal/create` will carry. */
  command?: string
  consent?: { capability?: string }
}

/** The conversation cwd first, then the extra roots; absolute and de-duplicated. */
export function kiroAllowedRoots(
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
function confine(raw: string, roots: readonly string[], what: string): KiroExecutionDecision {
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
      'Kleron only lets Kiro read, write and run commands inside the workspace.'
  }
}

/**
 * Decide one Kiro file or shell operation against the session's roots. A shell
 * decision covers the cwd only; approval of the command itself is
 * {@link KiroApprovals}' job, because WS28-7 calls this *before* the user has
 * answered.
 */
export function evaluateKiroExecution(
  op: KiroExecution,
  roots: readonly string[]
): KiroExecutionDecision {
  if (!roots.length)
    return { allow: false, reason: 'Refused: this Kiro session has no workspace root.' }
  if (op.kind !== 'shell') return confine(op.path, roots, 'path')
  if (!op.command.trim()) return { allow: false, reason: 'Refused: empty command.' }
  if (op.command.includes('\0'))
    return { allow: false, reason: 'Refused: the command contains a NUL byte.' }
  return confine(op.cwd || roots[0], roots, 'working directory')
}

/**
 * Env Kiro may set on a client terminal. Probed: only `KIRO_SESSION_ID` and
 * `AWS_SDK_UA_APP_ID`. Anything else is dropped, because the user approves a
 * command string, not an env map, and a variable like `BASH_ENV` or
 * `LD_PRELOAD` would run code the user never saw.
 */
export function kiroTerminalEnv(env: readonly EnvVariable[] | null | undefined): {
  env: Record<string, string>
  dropped: string[]
} {
  const out: Record<string, string> = {}
  const dropped: string[] = []
  for (const { name, value } of env ?? []) {
    if (/^KIRO_[A-Z0-9_]+$/.test(name) || name === 'AWS_SDK_UA_APP_ID') out[name] = value
    else dropped.push(name)
  }
  return { env: out, dropped }
}

/**
 * Shell commands the user approved in this session. Kiro asks permission
 * before every shell call and then sends `terminal/create` with the same
 * string, so approval is bound to that exact string:
 *
 * - `allow_once` approves one run, and only until the turn ends.
 * - `allow_always` approves that exact string for the rest of the session.
 *   Kiro's own saved rule may be a pattern, but Kleron doesn't widen it: a
 *   different command Kiro runs without asking is refused.
 *
 * Approving `ls` therefore never approves `ls && rm -rf x`.
 */
export class KiroApprovals {
  private once = new Map<string, number>()
  private always = new Set<string>()

  /** Note what the user chose on a permission request. Non-shell requests are ignored. */
  record(request: RequestPermissionRequest, response: RequestPermissionResponse): void {
    if (response.outcome.outcome !== 'selected') return
    const meta = kiroMeta<KiroPermissionMeta>(request)
    const command = meta?.command
    if (typeof command !== 'string' || !command) return
    if (meta?.consent?.capability !== undefined && meta.consent.capability !== 'shell') return
    const { optionId } = response.outcome
    const kind = request.options.find((o) => o.optionId === optionId)?.kind
    if (kind === 'allow_once') this.once.set(command, (this.once.get(command) ?? 0) + 1)
    else if (kind === 'allow_always') this.always.add(command)
  }

  /** Use up one approval for `command`. False when the user never approved it. */
  consume(command: string): boolean {
    if (this.always.has(command)) return true
    const left = this.once.get(command) ?? 0
    if (!left) return false
    if (left === 1) this.once.delete(command)
    else this.once.set(command, left - 1)
    return true
  }

  /** A turn ended: unused one-time approvals don't carry into the next. */
  endTurn(): void {
    this.once.clear()
  }

  clear(): void {
    this.once.clear()
    this.always.clear()
  }
}

/** The refusal for a shell command nobody approved. */
export function unapprovedCommandReason(command: string): string {
  return (
    `Refused: Kleron runs only shell commands the user approved in this chat, and ${JSON.stringify(command)} ` +
    "wasn't approved. A saved Kiro permission rule doesn't count. Tell the user the command was " +
    'refused so they can run it themselves.'
  )
}
