import { invokeIpc, onIpc, sendIpc } from '../ipc'
import type { DecisionTransportId } from '@shared/decision/types'
import type {
  KanbanCardCreate,
  KanbanCardUpdate,
  KanbanInitOptions,
  KanbanMigrateToLocalInput,
  WorkstreamConfig,
  WorkstreamCreate,
  WorkstreamDeleteOptions,
  WorkstreamRetireOptions,
  WorkstreamUpdate
} from '@shared/kanban'
import type { SpaceTag } from '@shared/spaces'
import type {
  CheckCancelOptions,
  CheckLogChunk,
  CheckRunDeletedEvent,
  CheckRunListOptions,
  CheckRunStart,
  CheckRunSummary,
  VerifyChatEvent,
  VerifyStuckInput
} from '@shared/checks'
import type {
  TrackerBindWorkstreamInput,
  TrackerProvider,
  TrackerRefreshOptions
} from '@shared/trackers'

export const kanbanApi = {
  // Jev decisions (WS23-3): one sample decision, all transports in order or just one.
  decisionTest: (transport?: DecisionTransportId) => invokeIpc('decision:test', transport),

  // Kanban store (0.9 — .kleron/ project data layer)
  kanbanIsInitialized: () => invokeIpc('kanban:isInitialized'),
  kanbanInit: (options?: KanbanInitOptions) => invokeIpc('kanban:init', options),
  kanbanGetBoard: (root?: string) => invokeIpc('kanban:getBoard', root),
  kanbanListCards: (filter?: { status?: string }) => invokeIpc('kanban:listCards', filter),
  kanbanGetCard: (taskId: string) => invokeIpc('kanban:getCard', taskId),
  kanbanCreateCard: (input: KanbanCardCreate) => invokeIpc('kanban:createCard', input),
  kanbanUpdateCard: (taskId: string, patch: KanbanCardUpdate) =>
    invokeIpc('kanban:updateCard', taskId, patch),
  kanbanMoveCard: (taskId: string, status: string, order?: number) =>
    invokeIpc('kanban:moveCard', taskId, status, order),
  kanbanDeleteCard: (taskId: string) => invokeIpc('kanban:deleteCard', taskId),
  kanbanGetCardPath: (taskId: string) => invokeIpc('kanban:getCardPath', taskId),
  kanbanGetChecksSuggestion: (opts?: { ignoreDismissed?: boolean }) =>
    invokeIpc('kanban:getChecksSuggestion', opts),
  kanbanSetUpChecks: () => invokeIpc('kanban:setUpChecks'),
  kanbanDismissChecksSuggestion: () => invokeIpc('kanban:dismissChecksSuggestion'),
  kanbanGetStorageStatus: () => invokeIpc('kanban:getStorageStatus'),
  kanbanMigrateToLocal: (input: KanbanMigrateToLocalInput) =>
    invokeIpc('kanban:migrateToLocal', input),
  kanbanDismissLocalBoardBanner: () => invokeIpc('kanban:dismissLocalBoardBanner'),
  onKanbanChanged: (callback: (tag?: SpaceTag) => void): (() => void) =>
    onIpc('kanban:changed', callback),

  // Verify flow (WS43-9): a chat card's bounce or stuck choices, and its ways out.
  onVerifyChat: (callback: (event: VerifyChatEvent) => void): (() => void) =>
    onIpc('checks:verify-chat', callback),
  verifyStuckAction: (input: VerifyStuckInput) => invokeIpc('checks:verify-stuck', input),

  // Checks panel, run chips & pushed live logs (WS43-11, WS70-5, C9-C11).
  checksRun: (start: CheckRunStart) => invokeIpc('checks:run', start),
  checksLatest: (pmRoot: string, dir: string | null) => invokeIpc('checks:latest', pmRoot, dir),
  checksCancel: (pmRoot: string, runId: string, opts?: CheckCancelOptions) =>
    invokeIpc('checks:cancel', pmRoot, runId, opts),
  checksKickBack: (pmRoot: string, runId: string) => invokeIpc('checks:kick-back', pmRoot, runId),
  checksList: (pmRoot: string, opts?: CheckRunListOptions) =>
    invokeIpc('checks:list', pmRoot, opts),
  checksGet: (pmRoot: string, runId: string) => invokeIpc('checks:get', pmRoot, runId),
  checksDelete: (pmRoot: string, runId: string) => invokeIpc('checks:delete', pmRoot, runId),
  checksSubscribeLog: (pmRoot: string, runId: string, checkName?: string) =>
    invokeIpc('checks:subscribe-log', pmRoot, runId, checkName),
  checksUnsubscribeLog: (runId: string) => sendIpc('checks:unsubscribe-log', runId),
  onCheckRunChanged: (callback: (run: CheckRunSummary) => void): (() => void) =>
    onIpc('checks:run-changed', callback),
  onCheckRunDeleted: (callback: (payload: CheckRunDeletedEvent) => void): (() => void) =>
    onIpc('checks:run-deleted', callback),
  onCheckLogChunk: (callback: (payload: CheckLogChunk) => void): (() => void) =>
    onIpc('checks:log-chunk', callback),

  // Workstreams (Phase W — .kleron/workstreams.json registry)
  workstreamGetSnapshot: () => invokeIpc('workstream:getSnapshot'),
  workstreamList: () => invokeIpc('workstream:list'),
  workstreamGet: (tag: string) => invokeIpc('workstream:get', tag),
  workstreamResolveConfig: () => invokeIpc('workstream:resolveConfig'),
  workstreamCreate: (input: WorkstreamCreate) => invokeIpc('workstream:create', input),
  workstreamUpdate: (tag: string, patch: WorkstreamUpdate) =>
    invokeIpc('workstream:update', tag, patch),
  workstreamDelete: (tag: string, options?: WorkstreamDeleteOptions) =>
    invokeIpc('workstream:delete', tag, options),
  workstreamRetire: (tag: string, options?: WorkstreamRetireOptions) =>
    invokeIpc('workstream:retire', tag, options),
  workstreamSetProjectConfig: (config: Partial<WorkstreamConfig> | null) =>
    invokeIpc('workstream:setProjectConfig', config),
  onWorkstreamsChanged: (callback: (tag?: SpaceTag) => void): (() => void) =>
    onIpc('workstreams:changed', callback),

  // External trackers (WS50-8 — pull-only Jira / GitHub / Linear / Link-only)
  trackerParseUrl: (url: string) => invokeIpc('tracker:parseUrl', url),
  trackerSearch: (provider: TrackerProvider, query: string) =>
    invokeIpc('tracker:search', provider, query),
  trackerTestConnection: (provider: TrackerProvider) =>
    invokeIpc('tracker:testConnection', provider),
  trackerBindWorkstream: (input: TrackerBindWorkstreamInput) =>
    invokeIpc('tracker:bindWorkstream', input),
  trackerUnbindWorkstream: (tag: string) => invokeIpc('tracker:unbindWorkstream', tag),
  trackerGetSnapshot: (tag: string) => invokeIpc('tracker:getSnapshot', tag),
  trackerListSnapshots: () => invokeIpc('tracker:listSnapshots'),
  trackerRefreshWorkstream: (tag: string, opts?: TrackerRefreshOptions) =>
    invokeIpc('tracker:refreshWorkstream', tag, opts),
  trackerMarkDriftReviewed: (tag: string) => invokeIpc('tracker:markDriftReviewed', tag)
}
