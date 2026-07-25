// =============================================================================
// Shared Ouro run lifecycle — used by IPC (loopHandlers) and MCP (kleron_ouro_*).
// =============================================================================
// Keeps create/start/background-drive/failure emission identical across surfaces
// so agents and the renderer never diverge on event or persistence semantics.
// =============================================================================

import type {
  CheckpointDecisionInput,
  LoopRun,
  LoopRunCreate,
  LoopRunEventType
} from '../../../shared/loop'
import { emitLoopRunEvent } from './emitLoopRunEvent'
import { loopGraphService } from './LoopGraphService'
import { loopRunService } from './loopRunHost'
import { getOuroRuntime } from './ouroRuntimeHost'

function emitFromRun(type: LoopRunEventType, run: LoopRun, reason?: string): void {
  emitLoopRunEvent({
    type,
    runId: run.id,
    graphId: run.graphId,
    state: run.state,
    at: new Date().toISOString(),
    ...(reason ? { reason } : {})
  })
}

/** Persist a new idle run and emit `run-created`. */
export function createOuroRun(input: LoopRunCreate): LoopRun {
  const run = loopRunService.create(input)
  emitFromRun('run-created', run)
  return run
}

/**
 * Transition idle → running, emit `run-started`, and pump `OuroRuntime` in the
 * background. Returns the started run immediately — callers must not await the
 * full loop. Pump failures persist/emit `run-failed` so the UI never sticks on
 * `running`.
 */
export function startOuroRun(runId: string, activeNodeId?: string | null): LoopRun {
  const run = loopRunService.start(runId, activeNodeId)
  emitFromRun('run-started', run)
  void getOuroRuntime()
    .drive(run.id)
    .catch((err) => {
      console.error('[loop] drive after start failed:', err)
      try {
        getOuroRuntime().failRun(run.id, err instanceof Error ? err.message : String(err))
      } catch (failErr) {
        console.error('[loop] failRun after drive crash failed:', failErr)
      }
    })
  return run
}

/**
 * Validate the graph exists, create a run, start it, and return the started run
 * without waiting for completion. Shared by MCP `kleron_ouro_run_loop`.
 */
export function runOuroLoop(loopId: string, activeNodeId?: string | null): LoopRun {
  const id = loopId?.trim()
  if (!id) throw new Error('A loopId is required.')
  // Confirms the definition exists against the open project root (throws if none).
  loopGraphService.read(id)
  const created = createOuroRun({ graphId: id })
  return startOuroRun(created.id, activeNodeId)
}

export function pauseOuroRun(runId: string, reason?: string): LoopRun {
  return getOuroRuntime().pause(runId, reason)
}

/** Soft resume — checkpoint gates must use {@link decideOuroRun}. */
export function resumeOuroRun(runId: string): Promise<LoopRun> {
  return getOuroRuntime().resume(runId)
}

export function decideOuroRun(runId: string, input: CheckpointDecisionInput): Promise<LoopRun> {
  return getOuroRuntime().decide(runId, input)
}

export function stopOuroRun(runId: string): LoopRun {
  const run = loopRunService.stop(runId)
  emitFromRun('run-stopped', run)
  return run
}

export function killOuroRun(runId: string): Promise<LoopRun> {
  return getOuroRuntime().kill(runId)
}

export function deleteOuroRun(runId: string): boolean {
  return loopRunService.delete(runId)
}
