import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { openSpace, setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useAgentRunsStore } from '../agentRuns'
import { useBackgroundTasksStore } from '../backgroundTasks'
import { useChatSend } from '@renderer/composables/useChatSend'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'
import { resetNotifyErrorDedupe } from '@renderer/utils/notifyError'
import type { ChatMessage } from '@renderer/types'
import type { ConversationSummary } from '@shared/chatDb'

vi.mock('@renderer/composables/useKickoff', () => ({
  useKickoff: () => ({ kickoff: vi.fn(), resolveStreamCwd: vi.fn(async () => '/proj') })
}))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => true
}))

const summary = (id: string, title = id): ConversationSummary =>
  ({
    id,
    title,
    pinned: false,
    updatedAt: 100,
    messageCount: 3,
    lastMessagePreview: 'previous',
    titleManuallySet: false
  }) as ConversationSummary

const msg = (id: string, content = 'hello'): ChatMessage => ({
  id,
  role: 'user',
  content,
  timestamp: '2026-11-15T00:00:00Z'
})

describe('chat store — dropped DB writes and project switch', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let toastAdd: ReturnType<typeof vi.fn>

  beforeEach(() => {
    resetNotifyErrorDedupe()
    toastAdd = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toastAdd }))
    h = setupHarness()
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.usageActivity = vi.fn()
    chat = useChatStore()
    openSpace()
  })

  it('aborts writeMessage summary mutation, notifies once, and marks read-only on null return', async () => {
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [summary('c1', 'Original')]
    )
    await chat.loadConversations()
    ;(h.api.chatListConversationSummaries as Mock).mockClear()
    ;(h.api.chatAddMessage as Mock).mockResolvedValueOnce(null)

    const persisted = await chat.persistMessage('c1', msg('m1', 'unsaved turn'))

    expect(persisted).toBe(false)
    expect(chat.isReadOnlyFor('c1')).toBe(true)
    expect(chat.summaryOf('c1')?.messageCount).toBe(3)
    expect(chat.summaryOf('c1')?.lastMessagePreview).toBe('previous')
    expect(h.api.chatListConversationSummaries).not.toHaveBeenCalled()
    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Chat not saved — project is no longer open',
        color: 'error'
      })
    )

    // Calling again for the same error within the dedupe window doesn't spam toasts
    ;(h.api.chatAddMessage as Mock).mockResolvedValueOnce(null)
    await chat.persistMessage('c1', msg('m2', 'still unsaved'))
    expect(toastAdd).toHaveBeenCalledTimes(1)
  })

  it('rolls back renameConversation and togglePin when chatUpdateConversation drops or throws', async () => {
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [summary('c1', 'Before')]
    )
    await chat.loadConversations()
    ;(h.api.chatUpdateConversation as Mock).mockResolvedValueOnce(null)
    await chat.renameConversation('c1', 'Lost Rename')
    expect(chat.summaryOf('c1')?.title).toBe('Before')
    expect(chat.summaryOf('c1')?.titleManuallySet).toBe(false)
    expect(chat.isReadOnlyFor('c1')).toBe(true)
    expect(toastAdd).toHaveBeenCalledTimes(1)

    resetNotifyErrorDedupe()
    ;(h.api.chatUpdateConversation as Mock).mockResolvedValueOnce(null)
    await chat.togglePin('c1')
    expect(chat.summaryOf('c1')?.pinned).toBe(false)
    expect(toastAdd).toHaveBeenCalledTimes(2)

    resetNotifyErrorDedupe()
    ;(h.api.chatUpdateConversation as Mock).mockRejectedValueOnce(new Error('sqlite busy'))
    await chat.renameConversation('c1', 'Errored Rename')
    expect(chat.summaryOf('c1')?.title).toBe('Before')
    expect(toastAdd).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Failed to save chat',
        color: 'error'
      })
    )
  })

  it('handles null drops across applyAgentTitle, deleteConversation, and run stores', async () => {
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [summary('c1', 'Initial')]
    )
    await chat.loadConversations()
    chat.setCurrentConversation('c1')
    const termId = streamTerminal('c1')
    chat.startAgentMessage(termId, 'Claude', 'i-tabler-robot', 'sonnet')

    // applyAgentTitle keeps original title on null
    ;(h.api.chatUpdateConversation as Mock).mockResolvedValueOnce(null)
    await chat.applyAgentTitle(termId, 'New Agent Title')
    expect(chat.summaryOf('c1')?.title).toBe('Initial')
    expect(chat.isReadOnlyFor('c1')).toBe(true)

    // agentRuns deleteRun routes through runConvWrite
    ;(h.api.chatDeleteAgentRun as Mock).mockResolvedValueOnce(null)
    useAgentRunsStore().deleteRun('c1', 'sonnet')
    await vi.waitFor(() => expect(h.api.chatDeleteAgentRun).toHaveBeenCalledWith('c1', 'sonnet'))

    // backgroundTasks subagent persist routes through runConvWrite
    ;(h.api.chatUpsertSubagentRun as Mock).mockResolvedValueOnce(null)
    const bg = useBackgroundTasksStore()
    bg.ingestEvent(
      streamEvent('agent:task-started', termId, {
        backgroundTask: {
          id: 'sub-1',
          description: 'Worker',
          status: 'running',
          startedAt: 1,
          subagent: { agentId: 'a1' }
        } as never
      })
    )
    await vi.waitFor(() =>
      expect(h.api.chatUpsertSubagentRun).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: 'c1', taskId: 'sub-1' })
      )
    )

    // deleteConversation handles null without wiping via loadConversations
    ;(h.api.chatListConversationSummaries as Mock).mockClear()
    ;(h.api.chatDeleteConversation as Mock).mockResolvedValueOnce(null)
    await chat.deleteConversation('c1')
    expect(h.api.chatListConversationSummaries).not.toHaveBeenCalled()
  })

  it('blocks useChatSend when read-only or when persistMessage drops before starting an agent', async () => {
    const { sendMessage } = useChatSend()
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue({
      id: 'claude-sonnet',
      label: 'Claude',
      brand: 'claude',
      cliCommand: 'claude',
      shell: 'bash',
      supportsResume: true
    } as never)
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [summary('c1')]
    )
    await chat.loadConversations()
    chat.ensureConvState('c1')

    // First send returns null from main DB: agent must NOT be launched
    ;(h.api.chatAddMessage as Mock).mockResolvedValueOnce(null)
    await sendMessage('c1', {
      id: 'u1',
      text: 'hello',
      agentPrompt: 'hello',
      displayContent: 'hello',
      queuedAt: '2026-11-15T00:00:00Z'
    })
    expect(h.api.claudeStreamStart).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).not.toHaveBeenCalled()
    expect(chat.isReadOnlyFor('c1')).toBe(true)

    // Subsequent send short-circuits before even calling chatAddMessage
    ;(h.api.chatAddMessage as Mock).mockClear()
    await sendMessage('c1', {
      id: 'u2',
      text: 'second',
      agentPrompt: 'second',
      displayContent: 'second',
      queuedAt: '2026-11-15T00:00:01Z'
    })
    expect(h.api.chatAddMessage).not.toHaveBeenCalled()
    expect(h.api.claudeStreamStart).not.toHaveBeenCalled()
  })

  it('marks a closed space read-only, silences expected teardown drops, and unlocks when it reopens', async () => {
    const lifecycle = useProjectLifecycle()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [summary('hub-1')] : [summary('space-1')]
    )
    await chat.loadConversations()
    chat.setCurrentConversation('space-1')
    chat.startAgentMessage(streamTerminal('space-1'), 'Claude', 'i-tabler-robot', 'sonnet')

    let releaseWrite!: (val: unknown) => void
    ;(h.api.chatAddMessage as Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseWrite = resolve
        })
    )
    const inflight = chat.persistMessage('space-1', msg('m-late', 'closing mid-write'))

    // Main ends the space's agent sessions (WS35-15); the store only drops its state.
    await lifecycle.emitClose('space:/projects/a')

    expect(chat.isReadOnlyFor('space-1')).toBe(true)
    expect(chat.isReadOnlyFor('hub-1')).toBe(false)

    // Late write finishing with null after close logs quietly instead of toasting
    releaseWrite(null)
    const ok = await inflight
    expect(ok).toBe(false)
    expect(toastAdd).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dropped after project close'))

    // Reopening the project and reloading conversations makes 'space-1' writable again
    await lifecycle.emitOpen({ path: '/projects/a', name: 'a' }, 'space:/projects/a')
    expect(chat.isReadOnlyFor('space-1')).toBe(false)
    warn.mockRestore()
  })

  it('ignores trailing parser and cost events for closed-space conversations without resurrecting state or agent runs', async () => {
    const lifecycle = useProjectLifecycle()
    chat.init()
    const agentRuns = useAgentRunsStore()
    agentRuns.init()
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [summary('space-1')]
    )
    await chat.loadConversations()
    chat.setCurrentConversation('space-1')
    chat.startAgentMessage(streamTerminal('space-1'), 'Antigravity', 'i-tabler-sparkles', 'gemini')
    h.emitParserEvent(streamEvent('turn:start', streamTerminal('space-1')))

    await lifecycle.emitClose('space:/projects/a')

    // Switch to another project with no shared conversations
    openSpace('/projects/b')
    ;(h.api.chatListConversationSummaries as Mock).mockResolvedValue([])
    ;(h.api.chatListAgentRuns as Mock).mockResolvedValue([])
    await lifecycle.emitOpen({ path: '/projects/b', name: 'b' }, 'space:/projects/b')
    ;(h.api.chatUpsertAgentRun as Mock).mockClear()

    // Late stream-teardown events arrive on the closed conversation's terminal id
    h.emitParserEvent(streamEvent('turn:start', streamTerminal('space-1')))
    h.emitParserEvent(
      streamEvent('agent:reasoning', streamTerminal('space-1'), { content: 'late token' })
    )
    h.emitParserCost({
      agentId: streamTerminal('space-1'),
      costUsd: 0.12,
      inputTokens: 0,
      outputTokens: 0,
      cacheCreateTokens: 0,
      cacheReadTokens: 0
    })
    h.emitParserEvent(streamEvent('agent:complete', streamTerminal('space-1')))
    h.emitStreamIdleEnd({ conversationId: 'space-1', terminalId: streamTerminal('space-1') })
    agentRuns.flushPersist()
    await new Promise((r) => setTimeout(r, 0))

    expect(chat.getMessagesFor('space-1')).toEqual([])
    expect(agentRuns.runs).toEqual([])
    expect(h.api.chatUpsertAgentRun).not.toHaveBeenCalled()
    expect(toastAdd).not.toHaveBeenCalled()
    agentRuns.destroy()
  })
})
