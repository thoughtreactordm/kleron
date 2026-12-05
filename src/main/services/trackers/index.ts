// =============================================================================
// Production TrackerService wiring — adapters + settings + secrets + SQLite
// =============================================================================
// Wires the 4 pull-only adapters in registry order (Jira → GitHub → Linear →
// Link-only) to SettingsService, SecretsService, WorkstreamService, and the
// per-project chat.db `ticket_snapshots` table.
// =============================================================================

import { net } from 'electron'
import { WORKSTREAMS_CHANGED_CHANNEL } from '../../../shared/kanban'
import { getChatDatabase } from '../ChatDatabase'
import { getPmRoot, spacesWithPmRoot } from '../projectState'
import { getSecretsService, secretsReady } from '../secretsHost'
import { settingsService } from '../SettingsService'
import { broadcast } from '../windowBroadcast'
import { workstreamService } from '../WorkstreamService'
import { GitHubAdapter } from './githubAdapter'
import { JiraAdapter } from './jiraAdapter'
import { LinearAdapter } from './linearAdapter'
import { LinkAdapter } from './linkAdapter'
import { SqliteTicketSnapshotStore } from './snapshotStore'
import { TrackerService } from './TrackerService'

let singleton: TrackerService | undefined

async function readSecret(
  key: 'trackers.jira.token' | 'trackers.github.token' | 'trackers.linear.apiKey'
): Promise<string> {
  await secretsReady()
  return getSecretsService().get(key)
}

function electronFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  return net.fetch(typeof input === 'string' ? input : input.toString(), init)
}

function createProductionTrackerService(): TrackerService {
  const jira = new JiraAdapter({
    getBaseUrl: () => settingsService.get('trackers.jira.baseUrl'),
    getConfig: async () => ({
      baseUrl: settingsService.get('trackers.jira.baseUrl'),
      authMode: settingsService.get('trackers.jira.authMode'),
      email: settingsService.get('trackers.jira.email'),
      token: await readSecret('trackers.jira.token')
    }),
    fetchImpl: electronFetch
  })

  const github = new GitHubAdapter({
    getToken: () => readSecret('trackers.github.token'),
    getCwd: () => getPmRoot() ?? undefined,
    fetchImpl: electronFetch
  })

  const linear = new LinearAdapter({
    getApiKey: () => readSecret('trackers.linear.apiKey'),
    fetchImpl: electronFetch
  })

  const link = new LinkAdapter()

  return new TrackerService({
    // Registry order: Jira → GitHub → Linear → Link-only fallback.
    adapters: [jira, github, linear, link],
    workstreams: workstreamService,
    getSnapshotStore: (pmRoot) => new SqliteTicketSnapshotStore(getChatDatabase(pmRoot)),
    resolvePmRoot: getPmRoot,
    onWorkstreamsChanged: (pmRoot) => {
      broadcast(WORKSTREAMS_CHANGED_CHANNEL, spacesWithPmRoot(pmRoot))
    }
  })
}

export function getTrackerService(): TrackerService {
  singleton ??= createProductionTrackerService()
  return singleton
}

export { TrackerService } from './TrackerService'
export { SqliteTicketSnapshotStore, type TicketSnapshotStore } from './snapshotStore'
export { JiraAdapter } from './jiraAdapter'
export { GitHubAdapter } from './githubAdapter'
export { LinearAdapter } from './linearAdapter'
export { LinkAdapter } from './linkAdapter'
export {
  TrackerError,
  isTrackerError,
  isTrackerAuthError,
  trackerProviderLabel,
  type TrackerAdapter,
  type TrackerErrorCode
} from './types'
