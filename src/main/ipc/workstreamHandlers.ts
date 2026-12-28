import { getChatDatabase } from '../services/ChatDatabase'
import { kanbanService } from '../services/KanbanService'
import { getPmRoot } from '../services/projectState'
import { settingsService } from '../services/SettingsService'
import { SqliteTicketSnapshotStore } from '../services/trackers/snapshotStore'
import { wikiService } from '../services/WikiService'
import { WorkstreamLifecycleService } from '../services/workstreamLifecycle'
import { workstreamService } from '../services/WorkstreamService'
import type {
  WorkstreamConfig,
  WorkstreamCreate,
  WorkstreamDeleteOptions,
  WorkstreamRetireOptions,
  WorkstreamUpdate
} from '../../shared/kanban'
import { handleIpc } from './typedIpc'

const workstreamLifecycle = new WorkstreamLifecycleService({
  workstreams: workstreamService,
  kanban: kanbanService,
  wiki: wikiService,
  deleteTrackerSnapshot: (tag) => {
    const pmRoot = getPmRoot()
    if (!pmRoot) return
    new SqliteTicketSnapshotStore(getChatDatabase(pmRoot)).delete(tag)
  },
  pruneCollapsedStream: (tag) => {
    const collapsed = settingsService.get('workstreams.streamsCollapsed')
    if (Array.isArray(collapsed) && collapsed.includes(tag)) {
      settingsService.set(
        'workstreams.streamsCollapsed',
        collapsed.filter((k) => k !== tag)
      )
    }
  }
})

/**
 * Pass-through to WorkstreamService and WorkstreamLifecycleService, which own
 * `.kleron/workstreams.json`. The renderer never touches the filesystem directly; gating
 * (per-project override, force) is layered above this in the settings UI and MCP service.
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

  handleIpc('workstream:delete', (_event, tag: string, options?: WorkstreamDeleteOptions) =>
    workstreamLifecycle.deleteWorkstream(tag, options)
  )

  handleIpc('workstream:retire', (_event, tag: string, options?: WorkstreamRetireOptions) =>
    workstreamLifecycle.retireWorkstream(tag, options)
  )

  handleIpc('workstream:setProjectConfig', (_event, config: Partial<WorkstreamConfig> | null) =>
    workstreamService.setProjectConfig(config)
  )
}
