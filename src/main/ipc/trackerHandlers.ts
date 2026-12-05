import type {
  TrackerBindWorkstreamInput,
  TrackerProvider,
  TrackerRefreshOptions
} from '../../shared/trackers'
import { getTrackerService } from '../services/trackers'
import { handleIpc } from './typedIpc'

/**
 * External tracker IPC — pull-only Jira / GitHub / Linear / Link-only adapters
 * and per-project SQLite ticket snapshots (spec-kanban-v2 §5.2, WS50-8).
 */
export function registerTrackerHandlers(): void {
  handleIpc('tracker:parseUrl', (_event, url: string) => getTrackerService().parseUrl(url))

  handleIpc('tracker:search', (_event, provider: TrackerProvider, query: string) =>
    getTrackerService().search(provider, query)
  )

  handleIpc('tracker:testConnection', (_event, provider: TrackerProvider) =>
    getTrackerService().testConnection(provider)
  )

  handleIpc('tracker:bindWorkstream', (_event, input: TrackerBindWorkstreamInput) =>
    getTrackerService().bindWorkstream(input)
  )

  handleIpc('tracker:unbindWorkstream', (_event, tag: string) =>
    getTrackerService().unbindWorkstream(tag)
  )

  handleIpc('tracker:getSnapshot', (_event, tag: string) => getTrackerService().getSnapshot(tag))

  handleIpc('tracker:listSnapshots', () => getTrackerService().listSnapshots())

  handleIpc('tracker:refreshWorkstream', (_event, tag: string, opts?: TrackerRefreshOptions) =>
    getTrackerService().refreshWorkstream(tag, opts)
  )

  handleIpc('tracker:markDriftReviewed', (_event, tag: string) =>
    getTrackerService().markDriftReviewed(tag)
  )
}
