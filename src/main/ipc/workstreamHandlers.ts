import { workstreamService } from '../services/WorkstreamService'
import type { WorkstreamConfig, WorkstreamCreate, WorkstreamUpdate } from '../../shared/kanban'
import { handleIpc } from './typedIpc'

/**
 * Workstream IPC — thin pass-through to WorkstreamService (main owns the
 * `.kleron/workstreams.json` registry). The renderer never touches the
 * filesystem directly; the board panel / manager drive the registry through
 * these channels. Gating (per-project override, force) is layered above in the
 * settings UI and MCP service (W2/W3).
 */
export function registerWorkstreamHandlers(): void {
  handleIpc('workstream:getSnapshot', () => workstreamService.getSnapshot())

  handleIpc('workstream:list', () => workstreamService.listWorkstreams())

  handleIpc('workstream:get', (_event, tag: string) => workstreamService.getWorkstream(tag))

  handleIpc('workstream:resolveConfig', () => workstreamService.resolveConfig())

  handleIpc('workstream:create', (_event, input: WorkstreamCreate) =>
    workstreamService.createWorkstream(input)
  )

  handleIpc('workstream:update', (_event, tag: string, patch: WorkstreamUpdate) =>
    workstreamService.updateWorkstream(tag, patch)
  )

  handleIpc('workstream:delete', (_event, tag: string) => workstreamService.deleteWorkstream(tag))

  handleIpc('workstream:setProjectConfig', (_event, config: Partial<WorkstreamConfig> | null) =>
    workstreamService.setProjectConfig(config)
  )
}
