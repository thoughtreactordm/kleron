import { vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import type { StreamEvent, StreamEventType, AgentCostData } from '@shared/streamEvents'
import type { BuildHandoffRequest, BuildHandoffResult } from '@shared/chatHandoff'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import { agentContentForHistory } from '@shared/chatTranscript'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useAppStore } from '@renderer/stores/app'

// ---------------------------------------------------------------------------
// Test harness for chat-store + stdoutParser characterization
// ---------------------------------------------------------------------------
//
// The renderer is a plain Vue 3 SPA whose only runtime boundary is `window.api`
// (the contextBridge IPC surface). These tests stub that boundary with vi.fn()s
// and drive the *real* chat store and the *real* `stdoutParser` ingestion path,
// so the suite locks observable behavior — not an approximation of it.
//
// Event-style IPC methods (`onParserEvent`, `onStreamIdleEnd`, …) capture their
// callbacks; the returned `emit*` helpers invoke them, simulating main-process
// stream events arriving in the renderer.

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

    // ── event subscriptions (capture callbacks) ──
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

    // ── squad (Needs you reads its asks beside the tiles' statuses) ──
    squadStatus: vi.fn(async () => [] as unknown[]),
    squadAsks: vi.fn(async () => [] as unknown[]),
    squadSummary: vi.fn(async () => null),
    squadList: vi.fn(async () => ({ familiars: [], broken: [], removedBuiltIns: [] })),

    // ── chat DB ──
    chatCreateConversation: vi.fn(async () => {}),
    chatUpdateConversation: vi.fn(async () => {}),
    chatAddMessage: vi.fn(async () => {}),
    chatSaveUnfinished: vi.fn(async () => true),
    chatUpdateMessage: vi.fn(async () => true),
    // Overloaded like the real bridge (WS20-2/9): a paged call (options passed)
    // resolves to a { messages, hasMore, nextBeforeSortOrder } envelope; a bare
    // call resolves to the legacy full-history array.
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

    // ── electron-store ──
    storeGet: vi.fn(async () => null as unknown),
    storeSet: vi.fn(async () => {}),
    storeSetSync: vi.fn(() => {}),

    // ── provider usage (a finished turn pings the poller) ──
    usageActivity: vi.fn(async () => {}),

    // ── claude stream session ──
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

    // ── worktrees ──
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

    // ── spaces (WS35-11): every open succeeds, ids follow the path ──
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

    // ── terminals ──
    terminalKill: vi.fn(),
    terminalSpawn: vi.fn(async () => {}),
    onTerminalExit: vi.fn(() => () => {}),
    terminalInterrupt: vi.fn(),
    terminalListShells: vi.fn(async () => [] as unknown[]),

    // ── ollama ──
    ollamaListModels: vi.fn(async () => ({ ok: true, result: [] as unknown[] })),
    chatTitleFromModel: vi.fn(async () => null as string | null),
    ollamaChatStream: vi.fn(async () => ({ ok: true })),
    ollamaChatAbort: vi.fn(),
    ollamaGenerate: vi.fn(async () => ({ ok: false, error: { message: 'unavailable' } })),

    // ── notifications (main applies the gate) ──
    notify: vi.fn(),

    // ── misc ──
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

/** Install the mock as the global `window.api`. */
export function installApi(mock: ApiMock): void {
  ;(globalThis as unknown as { window: { api: unknown } }).window.api = mock.api
}

let pinia: Pinia | null = null

/**
 * Fresh pinia + installed api mock for each test. Returns the harness. The
 * last test's pinia is disposed, so its stores' space lifecycle callbacks go
 * with it.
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
 * Show a project's space (its stores' state only, no lifecycle) and leave the
 * Hub, as when a space's chat panel has focus. The Hub chat keeps its own
 * focus and list, so space-side tests need this. The space id follows the
 * path, as the `spaceOpen` mock's does.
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
 * Let one animation frame elapse so the chat store's batched streaming deltas
 * flush into reactive `parts` (WS20-5). `appendPart` now buffers per terminal
 * and applies once per rAF; the node test env stubs rAF as a 0ms macrotask
 * (see vitest.setup.ts), so awaiting a macrotask observes the flushed parts.
 */
export function flushFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
