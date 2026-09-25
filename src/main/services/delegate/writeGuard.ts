/**
 * Write guard for Antigravity delegates.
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
import { fileURLToPath } from 'url'
import type {
  AntigravityCascadeClient,
  CascadeStep
} from '../../adapters/antigravity/AntigravityCascadeClient'
import {
  buildEditSnapshotsFromCodeActionStep,
  type CascadeCodeActionStep,
  type EditSnapshotResult
} from '../../adapters/antigravity/cascadeEditSnapshots'
import { isWithinProjectRoot } from './commandPolicy'

/** Cascade's native file-writing tools. */
const CASCADE_WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'edit_file',
  'delete_file',
  'move_file',
  'rename_file'
])

/** Argument keys a Cascade file tool uses for the path it touches. */
const CASCADE_PATH_ARG =
  /^(TargetFile|AbsolutePath|FilePath|File|Path|TargetPath|SourcePath|DestinationPath)$/i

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
  if (!CASCADE_WRITE_TOOLS.has(toolName) || !args) return null
  for (const [key, value] of Object.entries(args)) {
    if (!CASCADE_PATH_ARG.test(key) || typeof value !== 'string' || !value.trim()) continue
    return fromMaybeUri(value)
  }
  return null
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
  if (!CASCADE_WRITE_TOOLS.has(toolName) || !args) return null
  for (const [key, value] of Object.entries(args)) {
    if (!CASCADE_PATH_ARG.test(key) || typeof value !== 'string' || !value.trim()) continue
    if (!isWithinProjectRoot(root, fromMaybeUri(value))) return value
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
  return { action: 'restore', path: target, content: snapshot.beforeContent }
}

/** Find the CODE_ACTION step that executed `callId`, once it is terminal. */
function findWriteStep(steps: CascadeStep[], callId: string): CascadeStep | undefined {
  return steps.find(
    (s) =>
      s.type === 'CORTEX_STEP_TYPE_CODE_ACTION' &&
      s.metadata?.toolCall?.id === callId &&
      s.status !== 'CORTEX_STEP_STATUS_RUNNING' &&
      s.status !== 'CORTEX_STEP_STATUS_PENDING'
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
    if (!snapshot) await new Promise((r) => setTimeout(r, intervalMs))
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
