import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { atHub } from '@renderer/composables/hubState'
import { foldSquadFeedRows } from '@shared/familiar/squadFeed'
import type { Job } from '@shared/familiar/squad'

const notifyMock = vi.hoisted(() => vi.fn())
const sendOrQueueMock = vi.hoisted(() =>
  vi.fn<(chatId: string, msg: QueuedChatMessage) => Promise<void>>(async () => {})
)

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notifyMock }))
vi.mock('@renderer/composables/useChatSend', () => ({
  useChatSend: () => ({ sendOrQueue: sendOrQueueMock })
}))
vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({ goHub: vi.fn(), enterSpace: vi.fn(async () => true) })
}))

import { useSquadThreads } from '../useSquadThreads'

function makeRunningJob(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1',
    familiar: 'pip',
    spaceId: 'space-b',
    trigger: 'message',
    title: 'Investigate bug',
    brief: 'brief',
    branch: 'familiar/pip-bug',
    worktree: null,
    chatId: 'job-chat-1',
    state: 'running',
    costUsd: 0,
    costBaseUsd: 0,
    paid: false,
    tries: 1,
    verifyTries: 0,
    createdAt: 1_700_000_000_000,
    ...overrides
  }
}

const PIP_AVATAR = { species: 'cat', color: 'midnight' } as const

function queuedMsg(id: string, text: string): QueuedChatMessage {
  return {
    id,
    text,
    agentPrompt: text,
    displayContent: text,
    queuedAt: '2026-12-31T15:00:00.000Z'
  }
}

describe('useSquadThreads conversational steering bridge', () => {
  let h: ApiMock

  beforeEach(() => {
    notifyMock.mockClear()
    sendOrQueueMock.mockClear()
    h = setupHarness()
    atHub.value = true
    const hubSummaries: Array<Record<string, unknown>> = []
    h.api.chatCreateConversation = vi.fn(
      async (input: Record<string, unknown>, target?: string) => {
        if (target === 'hub') {
          hubSummaries.push({
            id: input.id,
            title: input.title,
            pinned: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            messageCount: 0,
            lastMessagePreview: null,
            origin: input.origin ?? null
          })
        }
      }
    )
    h.api.chatListConversationSummaries = vi.fn(async (scope?: string) =>
      scope === 'hub' ? [...hubSummaries] : []
    )
    h.api.squadRoster = vi.fn(async () => [
      { id: 'pip', name: 'Pip', avatar: PIP_AVATAR, outcome: '', on: true, agent: null }
    ])
    h.api.squadJobs = vi.fn(async () => [makeRunningJob()])
    h.api.onSquadChanged = vi.fn(() => () => {})
    h.api.onSquadThreadLine = vi.fn(() => () => {})
    h.api.onSquadDeliver = vi.fn(() => () => {})
  })

  it('posts a grounded in-thread acknowledgment linked to the job when steering', async () => {
    const chat = useChatStore()
    const threads = useSquadThreads()
    threads.roster.value = [
      { id: 'pip', name: 'Pip', avatar: PIP_AVATAR, outcome: '', on: true, agent: null }
    ]
    const threadId = await chat.createConversation('Pip', {
      hub: true,
      origin: { kind: 'squad', familiar: 'pip' },
      fixedTitle: true
    })

    const handled = await threads.intercept(threadId, queuedMsg('u1', 'Also cover null timestamps'))
    expect(handled).toBe(true)
    expect(sendOrQueueMock).toHaveBeenCalledWith(
      'job-chat-1',
      expect.objectContaining({ text: 'Also cover null timestamps', pinClaimHandled: true })
    )

    const messages = chat.getMessagesFor(threadId)
    const rows = foldSquadFeedRows(messages.map((msg) => ({ msg })))

    // User bubble carries subtle "Sent to ..." caption, followed by an in-thread agent reply with job link.
    expect(rows).toHaveLength(2)
    expect(rows[0].msg.role).toBe('user')
    expect(rows[0].userContext).toBe('Sent to Investigate bug')
    expect(rows[1].msg.role).toBe('agent')
    expect(rows[1].msg.content).toContain('Investigate bug')
    expect(rows[1].msg.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'squad-job-link',
          jobId: 'job-1',
          spaceId: 'space-b',
          chatId: 'job-chat-1',
          title: 'Investigate bug'
        })
      ])
    )
  })

  it('answers quick questions in-thread with active-job context without interrupting the job', async () => {
    const chat = useChatStore()
    const threads = useSquadThreads()
    threads.roster.value = [
      { id: 'pip', name: 'Pip', avatar: PIP_AVATAR, outcome: '', on: true, agent: null }
    ]
    const threadId = await chat.createConversation('Pip', {
      hub: true,
      origin: { kind: 'squad', familiar: 'pip' },
      fixedTitle: true
    })

    const msg = queuedMsg('u-q', 'What are you working on?')
    const handled = await threads.intercept(threadId, msg)

    expect(handled).toBe(false)
    expect(sendOrQueueMock).not.toHaveBeenCalled()
    expect(msg.agentPrompt).toContain('[Active job right now]')
    expect(msg.agentPrompt).toContain('Investigate bug')
    expect(msg.agentPrompt).toContain('What are you working on?')
  })

  it('relays the child job chat reply back into the Familiar thread once its turn settles', async () => {
    const chat = useChatStore()
    const threads = useSquadThreads()
    threads.install()
    threads.roster.value = [
      { id: 'pip', name: 'Pip', avatar: PIP_AVATAR, outcome: '', on: true, agent: null }
    ]
    const threadId = await chat.createConversation('Pip', {
      hub: true,
      origin: { kind: 'squad', familiar: 'pip' },
      fixedTitle: true
    })

    await threads.intercept(threadId, queuedMsg('u2', 'Use a Map instead'))
    const forwarded = sendOrQueueMock.mock.calls[0]?.[1]
    expect(forwarded?.id).toBeTruthy()

    // Simulate the job chat receiving the forwarded message and finishing its reply.
    chat.addMessageTo('job-chat-1', {
      id: forwarded.id,
      role: 'user',
      content: forwarded.text,
      timestamp: new Date().toISOString()
    })
    chat.addMessageTo('job-chat-1', {
      id: 'job-reply-1',
      role: 'agent',
      content: 'Switched the cache to a Map and verified all tests pass.',
      timestamp: new Date().toISOString(),
      streaming: false
    })

    await vi.waitFor(() => {
      const msgs = chat.getMessagesFor(threadId)
      expect(
        msgs.some(
          (m) =>
            m.role === 'agent' &&
            m.content.includes('Switched the cache to a Map and verified all tests pass.')
        )
      ).toBe(true)
    })

    const relayed = chat
      .getMessagesFor(threadId)
      .find((m) => m.content.includes('Switched the cache to a Map'))
    expect(relayed?.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'squad-job-link',
          chatId: 'job-chat-1',
          title: 'Investigate bug'
        })
      ])
    )
  })
})
