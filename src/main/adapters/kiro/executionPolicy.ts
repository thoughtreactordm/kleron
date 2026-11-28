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
 * The confinement itself is shared with every ACP chat (`../acp/executionPolicy`);
 * this file keeps Kiro's client-terminal pieces. Electron-free.
 */
import type {
  EnvVariable,
  RequestPermissionRequest,
  RequestPermissionResponse
} from '@agentclientprotocol/sdk'
import {
  acpAllowedRoots,
  evaluateAcpExecution,
  type AcpExecution,
  type AcpExecutionDecision
} from '../acp/executionPolicy'
import { kiroMeta, type KiroPermissionMeta } from './types'

export type KiroExecution = AcpExecution
export type KiroExecutionDecision = AcpExecutionDecision

/** The conversation cwd first, then the extra roots; absolute and de-duplicated. */
export const kiroAllowedRoots = acpAllowedRoots

/**
 * Decide one Kiro file or shell operation against the session's roots
 * (`evaluateAcpExecution`). Approval of a shell command itself is
 * {@link KiroApprovals}' job.
 */
export function evaluateKiroExecution(
  op: KiroExecution,
  roots: readonly string[]
): KiroExecutionDecision {
  return evaluateAcpExecution(op, roots, 'Kiro')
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
