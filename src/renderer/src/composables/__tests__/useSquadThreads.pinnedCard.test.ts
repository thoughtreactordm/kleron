import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { atHub } from '@renderer/composables/hubState'
import type { ChatMessagePart } from '@renderer/types'
import type { Job } from '@shared/familiar/squad'

const notifyMock = vi.hoisted(() => vi.fn())
const sendOrQueueMock = vi.hoisted(() => vi.fn(async () => {}))

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notifyMock }))
vi.mock('@renderer/composables/useChatSend', () => ({
  useChatSend: () => ({ sendOrQueue: sendOrQueueMock })
}))
vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({ goHub: vi.fn(), enterSpace: vi.fn(async () => true) })
}))

import { forwardAddressedQueued, useSquadThreads } from '../useSquadThreads'

interface ToastCall {
  title: string
  description?: string
  actions?: Array<{ label: string; onClick: () => void }>
}

function kanbanPart(taskId: string, title: string, workstreamId?: string): ChatMessagePart {
  return {
    type: 'kanban-card',
    taskId,
    title,
    status: 'To Do',
    priority: 'high',
    labels: [],
    ...(workstreamId ? { workstreamId } : {})
  }
}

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
    createdAt: 1700000000000,
    ...overrides
  }
}

const PIP_AVATAR = { species: 'cat', color: 'midnight' } as const

describe('useSquadThreads pinned card assignment', () => {
  let h: ApiMock
  let toasts: ToastCall[]

  beforeEach(() => {
    notifyMock.mockClear()
    sendOrQueueMock.mockClear()
    toasts = []
    vi.stubGlobal('useToast', () => ({
      add: (t: ToastCall) => {
        toasts.push(t)
        return { id: `toast-${toasts.length}` }
      },
      remove: vi.fn()
    }))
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
    h.api.taskClaimPinnedCard = vi.fn(async ({ conversationId, taskIds }) => ({
      taskId: taskIds[0],
      worktreeId: null,
      conversationId,
      createdAt: '2026-12-28T00:00:00Z'
    }))
    h.api.taskReleaseChatAssignment = vi.fn(async () => true)
  })

  it('claims a pinned card for the Familiar job chat when steering from the Familiar thread', async () => {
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

    const msg: QueuedChatMessage = {
      id: 'm1',
      text: 'work this card',
      agentPrompt: '[Context: 1 item pinned]\n\nwork this card',
      displayContent: 'work this card',
      parts: [kanbanPart('task-fam-1', 'Claim for job', 'WS69-3')],
      queuedAt: '2026-12-28T00:00:00Z'
    }

    const handled = await threads.intercept(threadId, msg)

    expect(handled).toBe(true)
    expect(h.api.taskClaimPinnedCard).toHaveBeenCalledWith({
      conversationId: 'job-chat-1',
      taskIds: ['task-fam-1']
    })
    expect(sendOrQueueMock).toHaveBeenCalledWith(
      'job-chat-1',
      expect.objectContaining({ pinClaimHandled: true, parts: msg.parts })
    )
    expect(toasts).toHaveLength(1)
    expect(toasts[0].title).toBe('Assigned to Pip')
    expect(toasts[0].description).toBe('WS69-3: Claim for job')

    const undo = toasts[0].actions?.find((a) => a.label === 'Undo')
    undo!.onClick()
    await vi.waitFor(() =>
      expect(h.api.taskReleaseChatAssignment).toHaveBeenCalledWith({
        taskId: 'task-fam-1',
        conversationId: 'job-chat-1'
      })
    )
  })

  it('forwards pinned cards on !name addressing in Hub and claims for the Familiar job chat', async () => {
    const chat = useChatStore()
    const threads = useSquadThreads()
    threads.roster.value = [
      { id: 'pip', name: 'Pip', avatar: PIP_AVATAR, outcome: '', on: true, agent: null }
    ]
    const hubChatId = await chat.createConversation('Hub', { hub: true })

    const msg: QueuedChatMessage = {
      id: 'm2',
      text: '!pip take this card',
      agentPrompt: '[Context: 1 item pinned]\n\n--- card ---\n\n!pip take this card',
      displayContent: '!pip take this card',
      parts: [kanbanPart('task-fam-2', 'Addressed card', 'WS69-3')],
      queuedAt: '2026-12-28T00:00:00Z'
    }

    const handled = await threads.intercept(hubChatId, msg)

    expect(handled).toBe(true)
    expect(h.api.taskClaimPinnedCard).toHaveBeenCalledWith({
      conversationId: 'job-chat-1',
      taskIds: ['task-fam-2']
    })
    expect(sendOrQueueMock).toHaveBeenCalledWith(
      'job-chat-1',
      expect.objectContaining({
        text: 'take this card',
        agentPrompt: '[Context: 1 item pinned]\n\n--- card ---\n\ntake this card',
        parts: msg.parts,
        pinClaimHandled: true
      })
    )
  })

  it('does not claim from intercept when the Familiar has no running job', async () => {
    h.api.squadJobs = vi.fn(async () => [])
    const chat = useChatStore()
    const threads = useSquadThreads()
    const threadId = await chat.createConversation('Pip', {
      hub: true,
      origin: { kind: 'squad', familiar: 'pip' },
      fixedTitle: true
    })

    const handled = await threads.intercept(threadId, {
      id: 'm3',
      text: 'hey',
      agentPrompt: 'hey',
      displayContent: 'hey',
      parts: [kanbanPart('task-no-job', 'Idle thread')],
      queuedAt: '2026-12-28T00:00:00Z'
    })

    expect(handled).toBe(false)
    expect(h.api.taskClaimPinnedCard).not.toHaveBeenCalled()
  })

  it('forwardAddressedQueued strips !name while preserving context prefix and parts', () => {
    const parts = [kanbanPart('t1', 'Card')]
    const out = forwardAddressedQueued(
      {
        id: 'orig',
        text: '!pip do this',
        agentPrompt: '[Context]\n\n!pip do this',
        displayContent: '!pip do this',
        parts,
        queuedAt: '2026-12-28T00:00:00Z'
      },
      'do this'
    )
    expect(out.text).toBe('do this')
    expect(out.agentPrompt).toBe('[Context]\n\ndo this')
    expect(out.parts).toEqual(parts)
  })
})
