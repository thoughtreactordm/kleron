// =============================================================================
// Phase X — WS-D — Apply-Path State Machine
// =============================================================================
// Implements the `staged → stashing → stashed → writing → written →
// awaiting-hmr → hmr-success|hmr-error|compile-error → (auto-reverting) →
// reverted | applied-final` state machine from WS-D spec §The apply-path
// state machine.
//
// Responsibilities:
//   1. Snapshot the worktree via `git stash push -u` before touching any file.
//   2. Write the edit atomically (temp file + rename in the same directory).
//   3. Wait for an HMR signal from WS-A, bounded by hmrWaitTimeoutMs.
//   4. On HMR error / compile error / timeout: auto-revert (if flag on) or
//      leave applied (user presses `u` to undo manually).
//
// Also exports `runUndoStateMachine` for the `u`-key undo path.
//
// Reference: WS-D spec §The apply-path state machine, §Roll-back Semantics.
// =============================================================================

import * as fs from 'fs'
import type {
  ApplyResult,
  ApplyState,
  HmrOutcome,
  ProposeEditInput,
  UndoResult
} from '@shared/builder/types/proposeEdit'
import type { ProjectMode } from '@shared/builder/preview'
import { stashPush, stashPop } from './stashSnapshot'
import { awaitHmrOutcome } from './hmrWatcher'
import type { PreviewSessionManager } from './PreviewSessionManager'

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface ApplyContext {
  proposalId: string
  input: ProposeEditInput
  /** Absolute path to the git worktree root. Used as cwd for git commands. */
  projectRoot: string
  sessionId: string
  /** Resolved from ProjectSupport.mode at apply time. */
  projectMode: ProjectMode
  /** From settings: builder.liveEdit.hmrWaitTimeoutMs */
  hmrWaitTimeoutMs: number
  /** From settings: builder.liveEdit.autoRevertOnHmrFailure */
  autoRevert: boolean
  manager: PreviewSessionManager
}

// ---------------------------------------------------------------------------
// Apply path
// ---------------------------------------------------------------------------

/**
 * Runs the apply-path state machine for a staged proposal.
 *
 * Happy path: staged → stashing → stashed → writing → written →
 *             awaiting-hmr → hmr-success → applied-final
 *
 * Error paths:
 *   - git stash fails → throws (no write, proposal must be re-staged)
 *   - file write fails → throws (stash already taken; user has snapshot)
 *   - HMR error/timeout + autoRevert on → auto-reverting → reverted
 *   - HMR error/timeout + autoRevert off → applied-final (manual `u`)
 */
export async function runApplyStateMachine(ctx: ApplyContext): Promise<ApplyResult> {
  const { proposalId, input, projectRoot, sessionId, hmrWaitTimeoutMs, autoRevert, manager } = ctx

  // ── stashing ──────────────────────────────────────────────────────────────
  logState(proposalId, { kind: 'stashing' })
  // stashPush throws GitStashError on non-zero exit — let it propagate.
  // The apply path must not write the file if the snapshot fails.
  const stashRef = await stashPush(projectRoot, proposalId)

  // ── stashed ───────────────────────────────────────────────────────────────
  logState(proposalId, { kind: 'stashed', stashRef })

  // ── writing ───────────────────────────────────────────────────────────────
  logState(proposalId, { kind: 'writing' })
  let writtenBytes: number
  try {
    writtenBytes = await atomicWrite(input, proposalId)
  } catch (err) {
    // Write failed. The stash snapshot is intact — user can pop manually.
    // Rethrow with context so the IPC layer can surface it clearly.
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      `[applyStateMachine] file write failed (stash ref ${stashRef} retained): ${msg}`
    )
  }

  // ── written ───────────────────────────────────────────────────────────────
  logState(proposalId, { kind: 'written', writtenAt: Date.now() })

  // ── awaiting-hmr ──────────────────────────────────────────────────────────
  let hmrOutcome: HmrOutcome
  if (ctx.projectMode === 'preview-only') {
    // No HMR signals expected in preview-only mode — treat as instant success.
    hmrOutcome = { kind: 'success', durationMs: 0 }
  } else {
    logState(proposalId, { kind: 'awaiting-hmr', deadlineAt: Date.now() + hmrWaitTimeoutMs })
    hmrOutcome = await awaitHmrOutcome(manager, sessionId, input.file, hmrWaitTimeoutMs)
  }

  // ── finalize ──────────────────────────────────────────────────────────────
  const isFailure =
    hmrOutcome.kind === 'hmr-error' ||
    hmrOutcome.kind === 'compile-error' ||
    hmrOutcome.kind === 'timeout'

  if (isFailure) {
    if (hmrOutcome.kind === 'compile-error') {
      logState(proposalId, {
        kind: 'compile-error',
        error: hmrOutcome.message,
        file: hmrOutcome.file
      })
    } else if (hmrOutcome.kind === 'hmr-error') {
      logState(proposalId, { kind: 'hmr-error', error: hmrOutcome.message })
    } else {
      // timeout
      logState(proposalId, {
        kind: 'hmr-error',
        error: `HMR timed out after ${hmrWaitTimeoutMs}ms`
      })
    }
  }

  if (isFailure && autoRevert) {
    logState(proposalId, {
      kind: 'auto-reverting',
      reason: hmrOutcome.kind === 'compile-error' ? 'compile-error' : 'hmr-error'
    })
    await stashPop(projectRoot, stashRef)
    const finalState: ApplyResult['finalState'] =
      hmrOutcome.kind === 'compile-error' ? 'reverted-compile-error' : 'reverted-hmr-error'
    logState(proposalId, {
      kind: 'reverted',
      reason: finalState === 'reverted-compile-error' ? 'compile-error' : 'hmr-error',
      stashPoppedAt: Date.now()
    })
    return { proposalId, stashRef, writtenBytes, hmrOutcome, finalState }
  }

  if (hmrOutcome.kind === 'success') {
    logState(proposalId, { kind: 'hmr-success', durationMs: hmrOutcome.durationMs })
  }
  logState(proposalId, { kind: 'applied-final' })
  return { proposalId, stashRef, writtenBytes, hmrOutcome, finalState: 'applied' }
}

// ---------------------------------------------------------------------------
// Undo path (`u` key after applied-final)
// ---------------------------------------------------------------------------

/**
 * Runs the undo path: pops the stash and waits for HMR to confirm the
 * revert rendered.
 *
 * `editedFile` is the same file that was written during apply — passed to
 * the HMR watcher so it waits for the correct module update.
 */
export async function runUndoStateMachine(
  proposalId: string,
  stashRef: string,
  editedFile: string,
  projectRoot: string,
  sessionId: string,
  projectMode: ProjectMode,
  hmrWaitTimeoutMs: number,
  manager: PreviewSessionManager
): Promise<UndoResult> {
  await stashPop(projectRoot, stashRef)

  let hmrOutcome: HmrOutcome
  if (projectMode === 'preview-only') {
    hmrOutcome = { kind: 'success', durationMs: 0 }
  } else {
    hmrOutcome = await awaitHmrOutcome(manager, sessionId, editedFile, hmrWaitTimeoutMs)
  }

  return { proposalId, stashRef, success: true, hmrOutcome }
}

// ---------------------------------------------------------------------------
// Atomic file write
// ---------------------------------------------------------------------------

/**
 * Reads the current file, applies the line/column range replacement, and
 * writes the result back atomically via a temp file in the same directory
 * (so the rename is guaranteed to be within the same filesystem).
 *
 * Returns the byte length of the new file content (UTF-8).
 */
async function atomicWrite(input: ProposeEditInput, proposalId: string): Promise<number> {
  const originalContent = await fs.promises.readFile(input.file, 'utf-8')
  const newContent = applyEditToContent(originalContent, input.range, input.newText)

  // Write to a temp file in the same directory, then rename over the target.
  // Using a fixed suffix keyed to proposalId avoids collisions from concurrent
  // proposals (the IPC layer refuses concurrent proposals, but defence in depth).
  const tmpPath = `${input.file}.allurbase-tmp-${proposalId.slice(0, 8)}`
  try {
    await fs.promises.writeFile(tmpPath, newContent, 'utf-8')
    await fs.promises.rename(tmpPath, input.file)
  } catch (err) {
    // Best-effort cleanup of the temp file.
    try {
      await fs.promises.unlink(tmpPath)
    } catch {
      // Ignore — the file may not exist if writeFile itself failed.
    }
    throw err
  }

  return Buffer.byteLength(newContent, 'utf-8')
}

// ---------------------------------------------------------------------------
// Edit application (range replacement)
// ---------------------------------------------------------------------------

/**
 * Applies a line/column range replacement to `content`.
 *
 * `range` is 1-based: startLine/startColumn are inclusive, endColumn is
 * exclusive (matches the ProposeEditInput contract from the WS-D spec).
 *
 * Preserves the original line-ending style (\r\n vs \n).
 */
export function applyEditToContent(
  content: string,
  range: ProposeEditInput['range'],
  newText: string
): string {
  const originalEnding = content.includes('\r\n') ? '\r\n' : '\n'
  const lines = content.split(/\r?\n/)

  if (range.startLine === range.endLine) {
    // Single-line replacement
    const line = lines[range.startLine - 1] ?? ''
    lines[range.startLine - 1] =
      line.slice(0, range.startColumn - 1) + newText + line.slice(range.endColumn - 1)
  } else {
    // Multi-line replacement: stitch prefix of start line + newText + suffix of end line
    const firstLine = lines[range.startLine - 1] ?? ''
    const lastLine = lines[range.endLine - 1] ?? ''
    const prefix = firstLine.slice(0, range.startColumn - 1)
    const suffix = lastLine.slice(range.endColumn - 1)
    lines.splice(
      range.startLine - 1,
      range.endLine - range.startLine + 1,
      prefix + newText + suffix
    )
  }

  return lines.join(originalEnding)
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

function logState(proposalId: string, state: ApplyState): void {
  console.log(`[applyStateMachine] proposal=${proposalId} state=${state.kind}`)
}
