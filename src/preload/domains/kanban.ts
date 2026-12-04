import { invokeIpc, onIpc } from '../ipc'
import type { DecisionTransportId } from '@shared/decision/types'
import type {
  KanbanCardCreate,
  KanbanCardUpdate,
  WorkstreamConfig,
  WorkstreamCreate,
  WorkstreamUpdate
} from '@shared/kanban'
import type { SpaceTag } from '@shared/spaces'
import type {
  CheckRunStart,
  CheckRunSummary,
  VerifyChatEvent,
  VerifyStuckInput
} from '@shared/checks'
import type { PlanApproveRequest, PlanRejectRequest, PlanTarget } from '@shared/plans'

export const kanbanApi = {
  // Jev decisions (WS23-3): one sample decision, all transports in order or just one.
  decisionTest: (transport?: DecisionTransportId) => invokeIpc('decision:test', transport),

  // Kanban store (0.9 — .kleron/ project data layer)
  kanbanIsInitialized: () => invokeIpc('kanban:isInitialized'),
  kanbanInit: () => invokeIpc('kanban:init'),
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
  kanbanGetChecksSuggestion: () => invokeIpc('kanban:getChecksSuggestion'),
  kanbanSetUpChecks: () => invokeIpc('kanban:setUpChecks'),
  kanbanSpecContext: (taskId: string) => invokeIpc('kanban:specContext', taskId),
  kanbanDismissChecksSuggestion: () => invokeIpc('kanban:dismissChecksSuggestion'),
  onKanbanChanged: (callback: (tag?: SpaceTag) => void): (() => void) =>
    onIpc('kanban:changed', callback),

  // Verify flow (WS43-9): a chat card's bounce or stuck choices, and its ways out.
  onVerifyChat: (callback: (event: VerifyChatEvent) => void): (() => void) =>
    onIpc('checks:verify-chat', callback),
  verifyStuckAction: (input: VerifyStuckInput) => invokeIpc('checks:verify-stuck', input),

  // Run chips and the log tab (WS43-11, K27).
  checksRun: (start: CheckRunStart) => invokeIpc('checks:run', start),
  checksLatest: (pmRoot: string, dir: string | null) => invokeIpc('checks:latest', pmRoot, dir),
  checksLog: (pmRoot: string, runId: string) => invokeIpc('checks:log', pmRoot, runId),
  onCheckRunChanged: (callback: (run: CheckRunSummary) => void): (() => void) =>
    onIpc('checks:run-changed', callback),

  // Plan approval (WS43-10): the Needs-you ask and the inline chat card.
  planView: (target: PlanTarget) => invokeIpc('plans:view', target),
  planApprove: (input: PlanApproveRequest) => invokeIpc('plans:approve', input),
  planReject: (input: PlanRejectRequest) => invokeIpc('plans:reject', input),

  // Workstreams (Phase W — .kleron/workstreams.json registry)
  workstreamGetSnapshot: () => invokeIpc('workstream:getSnapshot'),
  workstreamList: () => invokeIpc('workstream:list'),
  workstreamGet: (tag: string) => invokeIpc('workstream:get', tag),
  workstreamResolveConfig: () => invokeIpc('workstream:resolveConfig'),
  workstreamCreate: (input: WorkstreamCreate) => invokeIpc('workstream:create', input),
  workstreamUpdate: (tag: string, patch: WorkstreamUpdate) =>
    invokeIpc('workstream:update', tag, patch),
  workstreamDelete: (tag: string) => invokeIpc('workstream:delete', tag),
  workstreamSetProjectConfig: (config: Partial<WorkstreamConfig> | null) =>
    invokeIpc('workstream:setProjectConfig', config),
  onWorkstreamsChanged: (callback: (tag?: SpaceTag) => void): (() => void) =>
    onIpc('workstreams:changed', callback)
}
