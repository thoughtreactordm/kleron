import { ipcMain } from 'electron'
import {
  LOOP_RUN_EVENT_CHANNEL,
  type LoopGraphCreate,
  type LoopGraphUpdate,
  type LoopRun,
  type LoopRunCreate,
  type LoopRunEvent,
  type LoopRunEventType
} from '../../shared/loop'
import { loopGraphService } from '../services/loop/LoopGraphService'
import { loopRunService } from '../services/loop/LoopRunService'
import { broadcast } from '../services/windowBroadcast'

/**
 * Push a live-run event to every open window. Used by these handlers on
 * lifecycle transitions; OuroRuntime (LM-09) will call the same helper for
 * iteration / node ticks.
 */
export function emitLoopRunEvent(event: LoopRunEvent): void {
  broadcast(LOOP_RUN_EVENT_CHANNEL, event)
}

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
 * Ouro / loop IPC — thin pass-through to LoopGraphService + LoopRunService
 * (main owns `.kleron/loops/` and the SQLite run cursor). The renderer never
 * touches those stores directly; the future Ouro panel drives them here.
 *
 * Push channels (subscribe in preload):
 *  - `loop:changed` — graph file watcher (LoopWatcher / LM-03)
 *  - `loop:run-event` — live run status (this module + LM-09)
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

  // ── Run queries + lifecycle (LM-04) ────────────────────────────────────────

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
    return run
  })

  ipcMain.handle('loop:pause', (_event, runId: string, reason?: string) => {
    const run = loopRunService.pause(runId, reason)
    emitFromRun('run-paused', run, reason)
    return run
  })

  ipcMain.handle('loop:resume', (_event, runId: string) => {
    const run = loopRunService.resume(runId)
    emitFromRun('run-resumed', run)
    return run
  })

  ipcMain.handle('loop:stop', (_event, runId: string) => {
    const run = loopRunService.stop(runId)
    emitFromRun('run-stopped', run)
    return run
  })

  ipcMain.handle('loop:kill', (_event, runId: string) => {
    const run = loopRunService.kill(runId)
    emitFromRun('run-killed', run)
    return run
  })

  ipcMain.handle('loop:deleteRun', (_event, runId: string) => loopRunService.delete(runId))
}
