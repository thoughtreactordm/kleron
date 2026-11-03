/**
 * Write guard for Antigravity delegates and, since WS21-39, chat sessions
 * (`adapters/antigravity/session.ts`), which stop the turn instead of the job.
 *
 * Cascade's native file tools write server-side and are NOT confined to the
 * workspace. Live probes (PROTOCOL.md, 2026-09-25):
 *
 * - E2/E2c: under `'ask'`, writes anywhere under the user's HOME directory land
 *   with no permission prompt. Only paths outside home (another drive, or
 *   `C:\Users\Public`) park for permission.
 * - E2d: the write has already landed by the time its `tool_call` is visible
 *   to Kleron; cancelling on the announcement never beat it in 3/3 trials.
 * - The server's own switch (`outside_workspace_file_access_policy`) is an
 *   enterprise admin control and not settable by a client.
 *
 * So the delegate runner detects the first write outside the project, stops
 * the cascade, and reverts that write from the step's own diff (via
 * `cascadeEditSnapshots`), but only when the file on disk is still exactly
 * what the delegate wrote. Electron-free, so the live probes can exercise it.
 */
import { promises as fs } from 'fs'
import { resolve } from 'path'
import { fileURLToPath } from 'url'
import type {
  AntigravityCascadeClient,
  CascadeStep
} from '../../adapters/antigravity/AntigravityCascadeClient'
import {
  STEP_TYPE_CODE_ACTION,
  delay,
  isTerminalStepStatus
} from '../../adapters/antigravity/AntigravityCascadeProtocol'
import {
  buildEditSnapshotsFromCodeActionStep,
  cascadeWritePaths,
  type CascadeCodeActionStep,
  type EditSnapshotResult
} from '../../adapters/antigravity/cascadeEditSnapshots'
import { isRealPathWithinRoot } from '../../util/pathConfinement'

function fromMaybeUri(value: string): string {
  if (!value.startsWith('file://')) return value
  try {
    return fileURLToPath(value)
  } catch {
    return value
  }
}

/** The path a Cascade file-writing tool call targets, or null when it is not a write. */
export function cascadeWriteTarget(
  toolName: string,
  args: Record<string, unknown> | undefined
): string | null {
  const [target] = cascadeWritePaths(toolName, args)
  return target ? fromMaybeUri(target) : null
}

/**
 * A file write a read-only Antigravity delegate must not make. Cascade's native
 * file tools write server-side and do not park for permission, so any write —
 * inside the project or not — is an escape and follows the same stop-and-revert
 * path as an out-of-root write. Null when the call is not a write.
 */
export function findReadOnlyWrite(
  toolName: string,
  args: Record<string, unknown> | undefined
): string | null {
  return cascadeWriteTarget(toolName, args)
}

/**
 * The first path a Cascade file-writing tool call targets outside `root`, or
 * null when the call is not a write or stays inside. Accepts `file://` URIs as
 * well as plain paths.
 */
export function findOutsideRootWrite(
  root: string,
  toolName: string,
  args: Record<string, unknown> | undefined
): string | null {
  return findOutsideRootsWrite([root], toolName, args)
}

/**
 * `findOutsideRootWrite` against several allowed roots: a path escapes only
 * when it is inside none of them. Chat sessions (WS21-39) allow the
 * conversation's own Antigravity scratch folder as well as the workspace.
 * A relative path is resolved against the first root.
 */
export function findOutsideRootsWrite(
  roots: string[],
  toolName: string,
  args: Record<string, unknown> | undefined
): string | null {
  const [primary] = roots
  for (const path of cascadeWritePaths(toolName, args)) {
    const target = resolve(primary, fromMaybeUri(path))
    // Real paths: a write through a link in the project that lands outside it
    // is an escape, and a macOS `/private/var` alias of the root is not.
    if (!roots.some((root) => isRealPathWithinRoot(root, target))) return path
  }
  return null
}

export type WriteRevertPlan =
  | { action: 'delete'; path: string }
  | { action: 'restore'; path: string; content: string }
  | { action: 'skip'; path: string; reason: string }

const normalize = (text: string): string => text.replace(/\r\n/g, '\n').replace(/\n+$/, '')

/**
 * Decide how to undo an escaped write. Pure. Reverts only when the file on disk
 * (`current`, null when absent) still matches the delegate's write exactly, so
 * a change made by anything else since is never clobbered.
 */
export function planWriteRevert(
  snapshot: EditSnapshotResult,
  current: string | null
): WriteRevertPlan {
  const target = fromMaybeUri(snapshot.path)
  if (current === null) {
    return { action: 'skip', path: target, reason: 'the file is not on disk' }
  }
  if (normalize(current) !== normalize(snapshot.afterContent)) {
    return {
      action: 'skip',
      path: target,
      reason: "the file no longer matches the delegate's write, so it was left alone"
    }
  }
  if (snapshot.beforeContent === null) return { action: 'delete', path: target }
  return {
    action: 'restore',
    path: target,
    content: matchFileFormatting(snapshot.beforeContent, current)
  }
}

/**
 * The before image is rebuilt from diff lines joined with `\n`, which loses a
 * CRLF file's line endings and its final newline. Take both from the file on
 * disk, which the delegate edited in place.
 */
function matchFileFormatting(text: string, onDisk: string): string {
  let out = text.replace(/\r\n/g, '\n')
  if (/\n$/.test(onDisk) && !out.endsWith('\n')) out += '\n'
  return onDisk.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out
}

/** Find the CODE_ACTION step that executed `callId`, once it is terminal. */
function findWriteStep(steps: CascadeStep[], callId: string): CascadeStep | undefined {
  return steps.find(
    (s) =>
      s.type === STEP_TYPE_CODE_ACTION &&
      s.metadata?.toolCall?.id === callId &&
      isTerminalStepStatus(s.status)
  )
}

/**
 * Undo the escaped write made by tool call `callId`. Waits briefly for its step
 * to settle, reconstructs the before image from the step's diff, and applies
 * `planWriteRevert`. Never throws. Returns a one-line outcome for the job error
 * and the diagnostics log.
 */
export async function revertEscapedWrite(
  client: Pick<AntigravityCascadeClient, 'getCascadeTrajectorySteps'>,
  cascadeId: string,
  callId: string,
  opts: { attempts?: number; intervalMs?: number } = {}
): Promise<string> {
  const attempts = opts.attempts ?? 10
  const intervalMs = opts.intervalMs ?? 500
  let snapshot: EditSnapshotResult | null = null
  for (let i = 0; i < attempts && !snapshot; i++) {
    try {
      const { steps } = await client.getCascadeTrajectorySteps(cascadeId, 0)
      const step = findWriteStep(steps ?? [], callId)
      if (step) snapshot = buildEditSnapshotsFromCodeActionStep(step as CascadeCodeActionStep)
    } catch {
      // Transient poll failure: try again.
    }
    if (!snapshot) await delay(intervalMs)
  }
  if (!snapshot) return 'Not reverted: the write step could not be read back.'

  const target = fromMaybeUri(snapshot.path)
  const current = await fs.readFile(target, 'utf-8').catch(() => null)
  const plan = planWriteRevert(snapshot, current)
  try {
    if (plan.action === 'delete') {
      await fs.unlink(plan.path)
      return `Reverted: removed the file it created (${plan.path}).`
    }
    if (plan.action === 'restore') {
      await fs.writeFile(plan.path, plan.content, 'utf-8')
      return `Reverted: restored the original content of ${plan.path}.`
    }
    return `Not reverted: ${plan.reason} (${plan.path}).`
  } catch (err) {
    return `Not reverted: ${String(err)} (${plan.path}).`
  }
}
