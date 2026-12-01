import { ipcMain } from 'electron'
import { workstreamService } from '../services/WorkstreamService'
import type { WorkstreamConfig, WorkstreamCreate, WorkstreamUpdate } from '../../shared/kanban'

/**
 * Workstream IPC — thin pass-through to WorkstreamService (main owns the
 * `.kleron/workstreams.json` registry). The renderer never touches the
 * filesystem directly; the board panel / manager drive the registry through
 * these channels. Gating (per-project override, force) is layered above in the
 * settings UI and MCP service (W2/W3).
 */
export function registerWorkstreamHandlers(): void {
  ipcMain.handle('workstream:getSnapshot', () => workstreamService.getSnapshot())

  ipcMain.handle('workstream:list', () => workstreamService.listWorkstreams())

  ipcMain.handle('workstream:get', (_event, tag: string) => workstreamService.getWorkstream(tag))

  ipcMain.handle('workstream:resolveConfig', () => workstreamService.resolveConfig())

  ipcMain.handle('workstream:create', (_event, input: WorkstreamCreate) =>
    workstreamService.createWorkstream(input)
  )

  ipcMain.handle('workstream:update', (_event, tag: string, patch: WorkstreamUpdate) =>
    workstreamService.updateWorkstream(tag, patch)
  )

  ipcMain.handle('workstream:delete', (_event, tag: string) =>
    workstreamService.deleteWorkstream(tag)
  )

  ipcMain.handle(
    'workstream:setProjectConfig',
    (_event, config: Partial<WorkstreamConfig> | null) => workstreamService.setProjectConfig(config)
  )
}
