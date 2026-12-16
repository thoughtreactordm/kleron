import { invokeIpc, sendIpc, onIpc } from '../ipc'
import type { CreateMessageInput } from '@shared/chatDb'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import type {
  FamiliarLibraryClaimInput,
  FamiliarLibraryListFilter,
  FamiliarLibraryPinInput,
  FamiliarLibraryPromoteInput,
  FamiliarLibraryRemoveInput,
  FamiliarLibrarySaveInput
} from '@shared/familiar/library'
import type {
  FamiliarChange,
  JobParkedBy,
  SquadAvatar,
  SquadEventTrigger,
  SquadMemoryScope
} from '@shared/familiar/squad'
import type {
  SquadDeliverReply,
  SquadDeliverRequest,
  SquadJobLine,
  SquadMirrorReply
} from '@shared/familiar/squadThread'

export const squadApi = {
  // Squad (WS37-2): start a job by hand. Dev builds only; packaged builds reject it.
  squadDevStartJob: (input: {
    familiar: string
    space: string
    cardId?: string
    message?: string
  }) => invokeIpc('squad:dev-start-job', input),
  // Squad routing (WS37-5): the board's chips, a drop on an avatar, a route ask's answer.
  squadBoard: (spaceId: string) => invokeIpc('squad:board', spaceId),
  squadAssign: (input: { spaceId: string; cardIds: string[]; familiar: string }) =>
    invokeIpc('squad:assign', input),
  squadAnswerRoute: (input: { askId: string; familiar: string }) =>
    invokeIpc('squad:answer-route', input),
  onSquadChanged: (callback: () => void): (() => void) => onIpc('squad:changed', callback),
  // Familiar threads in the Hub (WS37-8).
  squadRoster: () => invokeIpc('squad:roster'),
  squadStatus: () => invokeIpc('squad:status'),
  // Needs you (WS37-11): the squad's open asks, a click on one, a stuck job's ways out.
  squadAsks: () => invokeIpc('squad:asks'),
  squadActAsk: (input: { id: string; action: 'do' | 'dismiss'; draft?: string }) =>
    invokeIpc('squad:act-ask', input),
  squadActAsks: (input: { ids: string[]; action: 'do' | 'dismiss' }) =>
    invokeIpc('squad:act-asks', input),
  squadRetryJob: (input: { jobId: string; hint: string }) => invokeIpc('squad:retry-job', input),
  squadStuckToTodo: (input: { jobId: string }) => invokeIpc('squad:stuck-to-todo', input),
  // The job chat (WS37-13): its header's job, Stop, and Take over (U14).
  squadJob: (jobId: string) => invokeIpc('squad:job', jobId),
  squadStopJob: (input: { jobId: string }) => invokeIpc('squad:stop-job', input),
  squadTakeOver: (input: { jobId: string }) => invokeIpc('squad:take-over', input),
  squadListParked: (familiar?: string) => invokeIpc('squad:list-parked', familiar),
  squadCancelJob: (input: { jobId: string }) => invokeIpc('squad:cancel-job', input),
  squadClearParked: (input?: { familiar?: string; reasons?: JobParkedBy[] }) =>
    invokeIpc('squad:clear-parked', input),
  squadSummary: () => invokeIpc('squad:summary'),
  squadPause: (input: { familiar?: string; paused: boolean }) => invokeIpc('squad:pause', input),
  // The squad list and the first-run card (U7, U9, U10): these work while the squad is off.
  squadList: () => invokeIpc('squad:list'),
  // Each Familiar's avatar as a PNG, for its chat app webhook (spec-familiar-squad U30).
  squadAvatarRenders: (renders: { familiar: string; png: string }[]) =>
    invokeIpc('squad:avatar-renders', renders),
  squadSetOn: (input: { familiar: string; on: boolean }) => invokeIpc('squad:set-on', input),
  squadSetTrigger: (input: { familiar: string; trigger: SquadEventTrigger; held: boolean }) =>
    invokeIpc('squad:set-trigger', input),
  squadSetLook: (input: { familiar: string; avatar: SquadAvatar }) =>
    invokeIpc('squad:set-look', input),
  squadSetAgent: (input: { familiar: string; agent: string | null }) =>
    invokeIpc('squad:set-agent', input),
  squadSetEffort: (input: { familiar: string; effort: ReasoningEffort | null }) =>
    invokeIpc('squad:set-effort', input),
  squadResetBuiltIn: (input: { familiar: string }) => invokeIpc('squad:reset-built-in', input),
  squadRemove: (input: { familiar: string }) => invokeIpc('squad:remove', input),
  squadRestoreBuiltIns: () => invokeIpc('squad:restore-built-ins'),
  squadDraftFamiliar: (sentence: string) => invokeIpc('squad:draft-familiar', sentence),
  squadCheckFamiliar: (file: string) => invokeIpc('squad:check-familiar', file),
  squadAddFamiliar: (file: string) => invokeIpc('squad:add-familiar', file),
  squadDomainFile: (familiar: string) => invokeIpc('squad:domain-file', familiar),
  // Settings → Squad's Memory section (U27).
  squadMemory: () => invokeIpc('squad:memory'),
  squadForgetMemory: (input: { id: string; scope: SquadMemoryScope }) =>
    invokeIpc('squad:forget-memory', input),
  // Familiar Library (spec-familiar-polish-2 FP4, WS60-5).
  squadLibraryList: (filter: FamiliarLibraryListFilter) => invokeIpc('squad:library-list', filter),
  squadLibraryRead: (id: string) => invokeIpc('squad:library-read', id),
  squadLibrarySave: (input: FamiliarLibrarySaveInput) => invokeIpc('squad:library-save', input),
  squadLibraryClaim: (input: FamiliarLibraryClaimInput) => invokeIpc('squad:library-claim', input),
  squadLibraryPin: (input: FamiliarLibraryPinInput) => invokeIpc('squad:library-pin', input),
  squadLibraryPromote: (input: FamiliarLibraryPromoteInput) =>
    invokeIpc('squad:library-promote', input),
  squadLibraryRemove: (input: FamiliarLibraryRemoveInput) =>
    invokeIpc('squad:library-remove', input),
  squadJobs: (familiar: string) => invokeIpc('squad:jobs', familiar),
  squadRouteMessage: (text: string) => invokeIpc('squad:route-message', text),
  squadSummarizeThread: (input: { name: string; transcript: string }) =>
    invokeIpc('squad:summarize-thread', input),
  squadCompactThread: (input: {
    conversationId: string
    foldIds: string[]
    summary: Omit<CreateMessageInput, 'sortOrder'>
  }) => invokeIpc('squad:compact-thread', input),
  onSquadThreadLine: (callback: (line: SquadJobLine) => void): (() => void) =>
    onIpc('squad:thread-line', callback),
  onSquadDeliver: (callback: (request: SquadDeliverRequest) => void): (() => void) =>
    onIpc('squad:deliver', callback),
  squadDeliverReply: (reply: SquadDeliverReply): void => sendIpc('squad:deliver-reply', reply),
  squadMirrorReply: (reply: SquadMirrorReply): void => sendIpc('squad:mirror-reply', reply),
  familiarLoginItem: () => invokeIpc('familiar:loginItem'),
  familiarConnectorStatus: () => invokeIpc('familiar:connectorStatus'),
  familiarConnectorPair: () => invokeIpc('familiar:connectorPair'),
  familiarConnectorUnpair: () => invokeIpc('familiar:connectorUnpair'),
  familiarConnectorTest: () => invokeIpc('familiar:connectorTest'),
  onFamiliarChanged: (callback: (change: FamiliarChange) => void): (() => void) =>
    onIpc('familiar:changed', callback)
}
