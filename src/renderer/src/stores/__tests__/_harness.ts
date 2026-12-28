import { vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import type { StreamEvent, StreamEventType, AgentCostData } from '@shared/streamEvents'
import type { BuildHandoffRequest, BuildHandoffResult } from '@shared/chatHandoff'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import { agentContentForHistory } from '@shared/chatTranscript'
import { emptyProseConfig } from '@shared/prose'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useAppStore } from '@renderer/stores/app'

// Test harness for chat-store and stdoutParser characterization. It stubs window.api, the only
// runtime boundary, with vi.fn()s and drives the real chat store and parser. The emit helpers
// invoke the captured event callbacks.

type Handler<T> = (payload: T) => void

export interface OllamaTokenPayload {
  sessionId: string
  token?: string
  done?: boolean
}

export interface ApiMock {
  api: Record<string, ReturnType<typeof vi.fn> | string>
  emitParserEvent(event: StreamEvent): void
  emitParserCost(cost: AgentCostData): void
  emitParserHandoff(handoff: unknown): void
  emitOllamaToken(payload: OllamaTokenPayload): void
  emitStreamIdleEnd(payload: { conversationId: string; terminalId: string }): void
  emitChatGroupsChanged(): void
  emitTerminalData(payload: { id: string; data: string }): void
  /** Number of currently-registered parser-event listeners (0 once destroyed). */
  parserListenerCount(): number
}

export function createApiMock(): ApiMock {
  const parser: Handler<StreamEvent>[] = []
  const cost: Handler<AgentCostData>[] = []
  const handoff: Handler<unknown>[] = []
  const ollamaToken: Handler<OllamaTokenPayload>[] = []
  const streamIdle: Handler<{ conversationId: string; terminalId: string }>[] = []
  const groupsChanged: Handler<void>[] = []
  const terminalData: Handler<{ id: string; data: string }>[] = []
  const mcpCancelled: Handler<{ conversationId: string; requestId: string }>[] = []

  const register = <T>(arr: Handler<T>[]): ReturnType<typeof vi.fn> =>
    vi.fn((cb: Handler<T>) => {
      arr.push(cb)
      return () => {
        const i = arr.indexOf(cb)
        if (i >= 0) arr.splice(i, 1)
      }
    })

  const api = {
    platform: 'linux',

    onParserEvent: register(parser),
    onParserCost: register(cost),
    onParserHandoff: register(handoff),
    onOllamaChatToken: register(ollamaToken),
    onStreamIdleEnd: register(streamIdle),
    onChatGroupsChanged: register(groupsChanged),
    onTerminalData: register(terminalData),
    onKleronMcpInteractionCancelled: register(mcpCancelled),
    onSquadChanged: vi.fn(() => () => {}),
    onUsageUpdate: vi.fn(() => () => {}),
    onProseConfigChanged: vi.fn(() => () => {}),
    proseGetConfig: vi.fn(async () => ({ config: emptyProseConfig(), recent: [], error: null })),

    squadStatus: vi.fn(async () => [] as unknown[]),
    squadAsks: vi.fn(async () => [] as unknown[]),
    squadSummary: vi.fn(async () => null),
    squadList: vi.fn(async () => ({ familiars: [], broken: [], removedBuiltIns: [] })),
    taskClaimPinnedCard: vi.fn(async () => null as unknown),
    taskReleaseChatAssignment: vi.fn(async () => false),

    chatCreateConversation: vi.fn(async () => {}),
    chatUpdateConversation: vi.fn(async () => {}),
    chatAddMessage: vi.fn(async () => {}),
    chatSaveUnfinished: vi.fn(async () => true),
    chatUpdateMessage: vi.fn(async () => true),
    // Overloaded like the real bridge: a paged call (options passed) resolves to a { messages,
    // hasMore, nextBeforeSortOrder } envelope, and a bare call resolves to the legacy full-history
    // array.
    chatGetMessages: vi.fn(async (_id: string, options?: unknown) =>
      options
        ? ({ messages: [], hasMore: false, nextBeforeSortOrder: null } as unknown)
        : ([] as unknown[])
    ),
    chatGetConversation: vi.fn(async () => null as unknown),
    chatListConversationSummaries: vi.fn(async () => [] as unknown[]),
    chatPruneConversations: vi.fn(async () => 0),
    chatDeleteConversation: vi.fn(async () => {}),
    chatDeleteMessage: vi.fn(async () => {}),
    chatUpsertAgentRun: vi.fn(async () => {}),
    chatListAgentRuns: vi.fn(async () => [] as unknown[]),
    chatDeleteAgentRun: vi.fn(async () => {}),
    chatUpsertSubagentRun: vi.fn(async () => {}),
    chatListSubagentRuns: vi.fn(async () => [] as unknown[]),
    claudeStreamDelegateTasks: vi.fn(async () => [] as unknown[]),
    claudeStreamRerunDelegates: vi.fn(async () => [] as unknown[]),
    chatCountSubagentRuns: vi.fn(async () => ({})),
    chatListGroups: vi.fn(async () => [] as unknown[]),
    chatCreateGroup: vi.fn(async (input: { name: string }) => ({
      id: `grp-${Math.random().toString(36).slice(2, 8)}`,
      name: input.name,
      iconKind: 'tabler',
      iconValue: 'i-tabler-folder',
      color: null,
      sortOrder: 0,
      collapsed: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    })),
    chatUpdateGroup: vi.fn(async (id: string, input: Record<string, unknown>) => ({
      id,
      name: 'Group',
      iconKind: 'tabler',
      iconValue: 'i-tabler-folder',
      color: null,
      sortOrder: 0,
      collapsed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...input
    })),
    chatReorderGroups: vi.fn(async () => {}),
    chatDeleteGroup: vi.fn(async () => {}),
    chatSetConversationGroup: vi.fn(async () => {}),
    chatRecordCompaction: vi.fn(async () => 1),
    chatUpdateCompactionCheckpoint: vi.fn(async () => ({ ok: true })),
    chatBuildHandoffContext: vi.fn(
      async (req: BuildHandoffRequest): Promise<BuildHandoffResult> => {
        const raw = (await api.chatGetMessages(req.conversationId)) as Array<{
          id: string
          role: string
          content: string
          agentLabel?: string
          brand?: BuildHandoffResult['fromBrand']
          unfinished?: boolean
        }>
        let sliced = Array.isArray(raw) ? raw : []
        if (req.excludeFromMessageId) {
          const cutAt = sliced.findIndex((m) => m.id === req.excludeFromMessageId)
          if (cutAt >= 0) sliced = sliced.slice(0, cutAt)
        }
        const clean = sliced.filter(
          (m) => !m.unfinished && !stopMarkerKind(m) && (m.role === 'user' || m.role === 'agent')
        )
        let isDelta = false
        let working = clean
        if (req.sinceMessageId) {
          const sinceIdx = clean.findIndex((m) => m.id === req.sinceMessageId)
          if (sinceIdx >= 0) {
            isDelta = true
            working = clean.slice(sinceIdx + 1)
          }
        }
        const turns = working
          .map((m) =>
            m.role === 'user'
              ? `    <user>${m.content}</user>`
              : `    <assistant agent="${m.agentLabel ?? 'Assistant'}">\n${agentContentForHistory(m.content)}\n    </assistant>`
          )
          .filter((line) => line.trim())
        if (turns.length === 0) {
          return {
            prefix: '',
            mode: isDelta ? 'delta' : 'verbatim',
            turnsIncluded: 0,
            estimatedTokens: 0,
            usedCheckpoint: false
          }
        }
        const lastAgent = [...working].reverse().find((m) => m.role === 'agent')
        const fromLabel = lastAgent?.agentLabel ?? 'previous agent'
        const prefix = isDelta
          ? `<intervening_turns agents="${fromLabel}" turns="${turns.length}">\n${turns.join('\n')}\n</intervening_turns>`
          : `<conversation_handoff from="${fromLabel}" to="${req.targetAgentLabel}" turns="${turns.length}">\n  <transcript>\n${turns.join('\n')}\n  </transcript>\n</conversation_handoff>`
        return {
          prefix,
          mode: isDelta ? 'delta' : 'verbatim',
          turnsIncluded: turns.length,
          estimatedTokens: Math.ceil(prefix.length / 4),
          usedCheckpoint: false,
          fromAgentLabel: fromLabel,
          ...(lastAgent?.brand && { fromBrand: lastAgent.brand })
        }
      }
    ),

    storeGet: vi.fn(async () => null as unknown),
    storeSet: vi.fn(async () => {}),
    storeSetSync: vi.fn(() => {}),

    // A finished turn pings the provider usage poller.
    usageActivity: vi.fn(async () => {}),

    claudeStreamIsAlive: vi.fn(async () => false),
    claudeStreamGetAgent: vi.fn(async () => null),
    claudeStreamLostResume: vi.fn(async () => false),
    claudeStreamGetActiveTurn: vi.fn(async () => null),
    claudeStreamEnd: vi.fn(),
    claudeStreamInterrupt: vi.fn(),
    claudeStreamStart: vi.fn(async () => {}),
    claudeStreamSendUser: vi.fn(async () => true),
    claudeStreamSetPermissionMode: vi.fn(async () => true),
    claudeStreamRespondToPermission: vi.fn(async () => ({
      delivered: true,
      needsResume: false
    })),
    kleronMcpIsInteractionDetached: vi.fn(async () => false),

    fsExists: vi.fn(async () => ({ exists: true })),

    worktreeList: vi.fn(async () => [] as unknown[]),
    worktreeChanges: vi.fn(async () => ({ files: [] as unknown[] })),
    worktreeChurn: vi.fn(async () => ({ files: 0, additions: 0, deletions: 0 })),
    worktreeCreate: vi.fn(async () => ({
      id: 'wt-x',
      branch: 'wt/x',
      path: '/tmp/wt-x',
      status: 'running',
      agentLabel: '',
      terminalId: '',
      createdAt: '2026-06-01T00:00:00Z'
    })),

    // Every spaceOpen call succeeds, and space ids follow the path.
    projectClaimHolder: vi.fn(async () => null),
    spaceOpen: vi.fn(async (input: { path: string }) => ({
      ok: true,
      spaceId: `space:${input.path}`,
      unavailable: [] as string[]
    })),
    spaceShow: vi.fn(async () => ({ ok: true })),
    spaceClose: vi.fn(async () => ({ ok: true })),
    spaceSuspend: vi.fn(async () => ({ ok: true })),
    workspaceGet: vi.fn(async () => null as unknown),
    spacesUpsert: vi.fn(async () => {}),

    terminalKill: vi.fn(),
    terminalSpawn: vi.fn(async () => {}),
    onTerminalExit: vi.fn(() => () => {}),
    terminalInterrupt: vi.fn(),
    terminalListShells: vi.fn(async () => [] as unknown[]),

    ollamaListModels: vi.fn(async () => ({ ok: true, result: [] as unknown[] })),
    chatTitleFromModel: vi.fn(async () => null as string | null),
    ollamaChatStream: vi.fn(async () => ({ ok: true })),
    ollamaChatAbort: vi.fn(),
    ollamaGenerate: vi.fn(async () => ({ ok: false, error: { message: 'unavailable' } })),

    // The main process applies the notification gate.
    notify: vi.fn(),

    popoutList: vi.fn(async () => [] as string[]),
    popoutCloseAll: vi.fn(async () => {}),
    popoutCreate: vi.fn(async () => null),
    popoutDockBack: vi.fn(async () => {}),
    popoutDispatch: vi.fn(async () => {}),
    gitDiffPatch: vi.fn(async () => ({ files: [] as unknown[] })),
    fsReadFile: vi.fn(async () => ''),
    fsReadFileIfExists: vi.fn(async () => null),
    capabilitiesDetect: vi.fn(async () => ({})),
    capabilitiesRefresh: vi.fn(async () => ({})),
    settingsGetAll: vi.fn(async () => ({})),
    settingsSet: vi.fn(async () => {}),
    settingsReset: vi.fn(async () => {}),
    settingsGetOverrideKeys: vi.fn(async () => [] as string[])
  }

  const emit = <T>(arr: Handler<T>[], payload: T): void => arr.slice().forEach((h) => h(payload))

  return {
    api,
    emitParserEvent: (e) => emit(parser, e),
    emitParserCost: (c) => emit(cost, c),
    emitParserHandoff: (h) => emit(handoff, h),
    emitOllamaToken: (p) => emit(ollamaToken, p),
    emitStreamIdleEnd: (p) => emit(streamIdle, p),
    emitChatGroupsChanged: () => emit(groupsChanged, undefined),
    emitTerminalData: (p) => emit(terminalData, p),
    parserListenerCount: () => parser.length
  }
}

export function installApi(mock: ApiMock): void {
  ;(globalThis as unknown as { window: { api: unknown } }).window.api = mock.api
}

let pinia: Pinia | null = null

/**
 * Gives each test a fresh pinia and api mock. The previous test's pinia is disposed, so its
 * stores' space lifecycle callbacks go with it.
 */
export function setupHarness(): ApiMock {
  if (pinia) disposePinia(pinia)
  pinia = createPinia()
  setActivePinia(pinia)
  atHub.value = true // as on launch with no project
  shownSpaceId.value = null
  const mock = createApiMock()
  installApi(mock)
  return mock
}

/**
 * Shows a project's space state without lifecycle and leaves the Hub, as when a space's chat has
 * focus. Space-side tests need this because the Hub chat keeps its own focus and list.
 */
export function openSpace(path = '/projects/a'): void {
  shownSpaceId.value = `space:${path}`
  useAppStore().currentProject = { path, name: path.split('/').pop() ?? path }
  atHub.value = false
}

let _seq = 0

/** Build a StreamEvent with sensible defaults; `agentId` is the routing key. */
export function streamEvent(
  type: StreamEventType,
  agentId: string,
  overrides: Partial<StreamEvent> = {}
): StreamEvent {
  return {
    type,
    agentId,
    timestamp: 1_000 + _seq++,
    message: overrides.message ?? `${type} event`,
    ...overrides
  }
}

/** `stream:{convId}` terminal id convention used by ClaudeStreamSession. */
export function streamTerminal(convId: string): string {
  return `stream:${convId}`
}

/**
 * Lets one frame's batched streaming deltas flush into reactive parts: appendPart buffers per
 * terminal and applies once per rAF. The node test env stubs rAF as a 0ms macrotask
 * (vitest.setup.ts), so awaiting one macrotask observes the flush.
 */
export function flushFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
