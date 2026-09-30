import { ipcMain } from 'electron'
import {
  type CheckpointDecisionInput,
  type LoopGraphCreate,
  type LoopGraphUpdate,
  type LoopRunCreate
} from '../../shared/loop'
import { emitLoopRunEvent } from '../services/loop/emitLoopRunEvent'
import {
  loopGraphService,
  setDefaultMaxIterationsProvider
} from '../services/loop/LoopGraphService'
import { settingsService } from '../services/SettingsService'
import { loopRunService } from '../services/loop/loopRunHost'
import {
  createOuroRun,
  decideOuroRun,
  killOuroRun,
  pauseOuroRun,
  resumeOuroRun,
  startOuroRun,
  stopOuroRun
} from '../services/loop/ouroLifecycle'

/** Re-export for callers that historically imported from this module. */
export { emitLoopRunEvent }

/**
 * Ouro / loop IPC — graph CRUD + run lifecycle + checkpoint decisions.
 * The renderer never touches `.kleron/loops/` or the SQLite run cursor directly.
 *
 * Push channels (subscribe in preload):
 *  - `loop:changed` — graph file watcher (LoopWatcher / LM-03)
 *  - `loop:run-event` — live run status (this module + LM-09 / LM-11)
 *
 * Lifecycle mutations share {@link ../services/loop/ouroLifecycle} with MCP
 * (`kleron_ouro_*`) so IPC and agents stay event-/persistence-identical.
 */
export function registerLoopHandlers(): void {
  setDefaultMaxIterationsProvider(() => settingsService.get('ouro.maxIterations'))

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

  ipcMain.handle('loop:createRun', (_event, input: LoopRunCreate) => createOuroRun(input))

  ipcMain.handle('loop:start', (_event, runId: string, activeNodeId?: string | null) =>
    startOuroRun(runId, activeNodeId)
  )

  ipcMain.handle('loop:pause', (_event, runId: string, reason?: string) =>
    pauseOuroRun(runId, reason)
  )

  ipcMain.handle('loop:resume', (_event, runId: string) => {
    // Soft resume only — checkpoint gates must use loop:decide (LM-11).
    return resumeOuroRun(runId)
  })

  /**
   * LM-11 — approve / reject / edit-and-continue at a paused gate.
   * Awaits the subsequent drive until the next pause or terminal status.
   */
  ipcMain.handle('loop:decide', (_event, runId: string, input: CheckpointDecisionInput) =>
    decideOuroRun(runId, input)
  )

  ipcMain.handle('loop:stop', (_event, runId: string) => stopOuroRun(runId))

  ipcMain.handle('loop:kill', (_event, runId: string) => killOuroRun(runId))

  ipcMain.handle('loop:deleteRun', (_event, runId: string) => loopRunService.delete(runId))
}
