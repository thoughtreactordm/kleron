import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isReactive } from 'vue'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useBackgroundTasksStore } from '../backgroundTasks'
import type { BackgroundTask } from '@shared/streamEvents'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

// ---------------------------------------------------------------------------
// Freeze completed messages + LRU conversation eviction (WS20-10).
//
// Completed messages (DB-hydrated, older-page, and turn-finalized) are dropped
// out of Vue's reactive graph via markRaw so historical transcripts stop
// growing the dep-tracking cost. `convStates` is LRU-bounded so visiting many
// conversations can't leak memory: only the focused thread, panel-bound
// threads, live turns, and the few most-recently-focused survive; the rest are
// evicted and re-hydrated from SQLite on next selection.
// ---------------------------------------------------------------------------

function persistedMsg(
  id: string,
  sortOrder: number,
  role: 'user' | 'agent' = 'user'
): {
  id: string
  role: 'user' | 'agent'
  content: string
  timestamp: number
  sortOrder: number
  parts: never[]
} {
  return { id, role, content: id, timestamp: sortOrder, sortOrder, parts: [] }
}

function mockPage(
  h: ApiMock,
  page: { messages: unknown[]; hasMore: boolean; nextBeforeSortOrder: number | null }
): void {
  ;(h.api.chatGetMessages as ReturnType<typeof vi.fn>).mockResolvedValueOnce(page)
}

function getMessagesCallsFor(h: ApiMock, id: string): number {
  return (h.api.chatGetMessages as ReturnType<typeof vi.fn>).mock.calls.filter((c) => c[0] === id)
    .length
}

describe('chat store — freeze completed messages (WS20-10)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('DB-hydrated messages are markRaw, not reactive proxies', async () => {
    mockPage(h, {
      messages: [persistedMsg('m0', 0), persistedMsg('m1', 1, 'agent')],
      hasMore: false,
      nextBeforeSortOrder: null
    })
    await chat.hydrateConversation('conv-hydrated')

    const msgs = chat.getMessagesFor('conv-hydrated')
    expect(msgs.map((m) => m.id)).toEqual(['m0', 'm1'])
    // Reading an element out of the reactive `messages` array normally returns a
    // reactive proxy; markRaw makes Vue return the raw object untouched.
    expect(isReactive(msgs[0])).toBe(false)
    expect(isReactive(msgs[1])).toBe(false)
  })

  it('older-page messages are frozen when prepended', async () => {
    mockPage(h, {
      messages: [persistedMsg('m50', 50)],
      hasMore: true,
      nextBeforeSortOrder: 50
    })
    await chat.hydrateConversation('conv-older')

    mockPage(h, {
      messages: [persistedMsg('m0', 0), persistedMsg('m1', 1)],
      hasMore: false,
      nextBeforeSortOrder: null
    })
    await chat.loadOlderMessages('conv-older')

    const msgs = chat.getMessagesFor('conv-older')
    expect(msgs.map((m) => m.id)).toEqual(['m0', 'm1', 'm50'])
    expect(msgs.every((m) => !isReactive(m))).toBe(true)
  })

  it('a finished agent turn freezes its bubble out of the reactive graph', async () => {
    const convId = 'conv-turn'
    const term = streamTerminal(convId)
    chat.setCurrentConversation(convId)
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'opus', 'claude')

    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'hello world' }))
    await flushFrame()

    // While streaming the bubble must stay reactive (live rendering needs it).
    expect(isReactive(chat.getMessagesFor(convId).at(-1))).toBe(true)

    h.emitParserEvent(streamEvent('agent:complete', term))
    // Let the completion chain (plan enhance → diff card → freeze → persist)
    // settle across its awaited microtasks.
    await flushFrame()
    await flushFrame()

    const last = chat.getMessagesFor(convId).at(-1)
    expect(last?.streaming).toBe(false)
    expect(isReactive(last)).toBe(false)
  })
})

describe('chat store — LRU conversation eviction (WS20-10)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('retains the most-recently-focused threads and re-hydrates evicted ones', async () => {
    // Visit 10 distinct conversations in one chat zone (no panels bound in the
    // test env, so nothing but the LRU window protects them).
    for (let i = 1; i <= 10; i++) {
      await chat.switchConversation(`c${i}`)
    }
    await flushFrame()

    // c1 was hydrated exactly once during the walk and then evicted (it fell
    // outside the retention window well before the walk ended).
    expect(getMessagesCallsFor(h, 'c1')).toBe(1)

    // Re-focus a retained thread: no second DB read — it's still in convStates.
    await chat.switchConversation('c9')
    await flushFrame()
    expect(getMessagesCallsFor(h, 'c9')).toBe(1)

    // Re-focus the evicted thread: it must re-hydrate via a fresh paginated read.
    await chat.switchConversation('c1')
    await flushFrame()
    expect(getMessagesCallsFor(h, 'c1')).toBe(2)
  })

  it('never evicts a conversation with a live streaming turn', async () => {
    // Start a turn on c-live, then wander through enough other conversations to
    // push it out of the plain MRU window.
    const term = streamTerminal('c-live')
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'opus', 'claude')
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'working' }))
    await flushFrame()

    for (let i = 1; i <= 6; i++) {
      await chat.switchConversation(`o${i}`)
    }
    await flushFrame()

    // The live thread was never re-read from the DB — it stayed hydrated in
    // memory throughout (a fresh switch back triggers no cold load).
    const before = getMessagesCallsFor(h, 'c-live')
    await chat.switchConversation('c-live')
    await flushFrame()
    expect(getMessagesCallsFor(h, 'c-live')).toBe(before)
    expect(chat.getMessagesFor('c-live').length).toBeGreaterThan(0)
  })
})

describe('chat store — eviction frees subagent history (WS25-3)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let bg: ReturnType<typeof useBackgroundTasksStore>

  function subagentTask(id: string, status: BackgroundTask['status']): BackgroundTask {
    return {
      id,
      label: id,
      status,
      startedAt: 1_000,
      subagent: { role: 'Reviewer' }
    } as BackgroundTask
  }

  function listSubagentCallsFor(id: string): number {
    return (h.api.chatListSubagentRuns as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c) => c[0] === id
    ).length
  }

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    bg = useBackgroundTasksStore()
    bg.init()
    initStdoutParser()
    ;(h.api.chatListSubagentRuns as ReturnType<typeof vi.fn>).mockImplementation(
      async (convId: string) =>
        convId === 'c-done'
          ? [{ taskId: 't-done', task: subagentTask('t-done', 'done'), steps: [] }]
          : []
    )
  })

  afterEach(() => {
    destroyStdoutParser()
    bg.destroy()
  })

  it('drops an evicted conversation with no running tasks and re-hydrates it on reopen', async () => {
    await chat.switchConversation('c-done')
    await flushFrame()
    expect(bg.subagentsFor('c-done')).toHaveLength(1)

    for (let i = 1; i <= 6; i++) await chat.switchConversation(`o${i}`)
    await flushFrame()
    expect(bg.subagentsFor('c-done')).toHaveLength(0)

    await chat.switchConversation('c-done')
    await flushFrame()
    expect(listSubagentCallsFor('c-done')).toBe(2)
    expect(bg.subagentsFor('c-done')).toHaveLength(1)
  })

  it('keeps the subagents of a conversation with a running task', async () => {
    await chat.switchConversation('c-run')
    h.emitParserEvent(
      streamEvent('agent:task-started', streamTerminal('c-run'), {
        backgroundTask: subagentTask('t-run', 'running')
      })
    )
    await flushFrame()
    expect(bg.countFor('c-run')).toBe(1)

    for (let i = 1; i <= 6; i++) await chat.switchConversation(`o${i}`)
    await flushFrame()
    expect(bg.countFor('c-run')).toBe(1)
    expect(bg.subagentsFor('c-run')).toHaveLength(1)
  })
})
