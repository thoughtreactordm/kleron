import { ipcMain } from 'electron'
import {
  type CheckpointDecisionInput,
  type LoopGraphCreate,
  type LoopGraphUpdate,
  type LoopRun,
  type LoopRunCreate,
  type LoopRunEventType
} from '../../shared/loop'
import { emitLoopRunEvent } from '../services/loop/emitLoopRunEvent'
import { loopGraphService } from '../services/loop/LoopGraphService'
import { loopRunService } from '../services/loop/loopRunHost'
import { getOuroRuntime } from '../services/loop/ouroRuntimeHost'

/** Re-export for callers that historically imported from this module. */
export { emitLoopRunEvent }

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

/**
 * Ouro / loop IPC — graph CRUD + run lifecycle + checkpoint decisions.
 * The renderer never touches `.kleron/loops/` or the SQLite run cursor directly.
 *
 * Push channels (subscribe in preload):
 *  - `loop:changed` — graph file watcher (LoopWatcher / LM-03)
 *  - `loop:run-event` — live run status (this module + LM-09 / LM-11)
 */
export function registerLoopHandlers(): void {
  // ── Graph CRUD (LM-03) ─────────────────────────────────────────────────────

  ipcMain.handle('loop:listGraphs', () => loopGraphService.list())

  ipcMain.handle('loop:getGraph', (_event, id: string) => loopGraphService.get(id))

  ipcMain.handle('loop:createGraph', (_event, input: LoopGraphCreate) =>
    loopGraphService.create(input)
  )

  ipcMain.handle('loop:updateGraph', (_event, id: string, patch: LoopGraphUpdate) =>
    loopGraphService.update(id, patch)
  )

  ipcMain.handle('loop:deleteGraph', (_event, id: string) => loopGraphService.delete(id))

  // ── Run queries + lifecycle (LM-04 / LM-09 / LM-11) ─────────────────────────

  ipcMain.handle('loop:listRuns', (_event, graphId?: string) => loopRunService.list(graphId))

  ipcMain.handle('loop:getRun', (_event, runId: string) => loopRunService.get(runId))

  ipcMain.handle('loop:listIterations', (_event, runId: string) =>
    loopRunService.listIterations(runId)
  )

  ipcMain.handle('loop:createRun', (_event, input: LoopRunCreate) => {
    const run = loopRunService.create(input)
    emitFromRun('run-created', run)
    return run
  })

  ipcMain.handle('loop:start', (_event, runId: string, activeNodeId?: string | null) => {
    const run = loopRunService.start(runId, activeNodeId)
    emitFromRun('run-started', run)
    // Drive in the background — long runs must not block the IPC reply.
    void getOuroRuntime()
      .drive(run.id)
      .catch((err) => {
        console.error('[loop] drive after start failed:', err)
        // Persist the failure + emit run-failed so the UI never shows a
        // stuck `running` run when the pump itself crashes.
        try {
          getOuroRuntime().failRun(run.id, err instanceof Error ? err.message : String(err))
        } catch (failErr) {
          console.error('[loop] failRun after drive crash failed:', failErr)
        }
      })
    return run
  })

  ipcMain.handle('loop:pause', (_event, runId: string, reason?: string) => {
    return getOuroRuntime().pause(runId, reason)
  })

  ipcMain.handle('loop:resume', (_event, runId: string) => {
    // Soft resume only — checkpoint gates must use loop:decide (LM-11).
    return getOuroRuntime().resume(runId)
  })

  /**
   * LM-11 — approve / reject / edit-and-continue at a paused gate.
   * Awaits the subsequent drive until the next pause or terminal status.
   */
  ipcMain.handle('loop:decide', (_event, runId: string, input: CheckpointDecisionInput) => {
    return getOuroRuntime().decide(runId, input)
  })

  ipcMain.handle('loop:stop', (_event, runId: string) => {
    const run = loopRunService.stop(runId)
    emitFromRun('run-stopped', run)
    return run
  })

  ipcMain.handle('loop:kill', (_event, runId: string) => {
    return getOuroRuntime().kill(runId)
  })

  ipcMain.handle('loop:deleteRun', (_event, runId: string) => loopRunService.delete(runId))
}
