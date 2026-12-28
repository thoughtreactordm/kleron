import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import type { AgentConfig, ChatMessagePart } from '@renderer/types'
import type { TaskWorktreeBinding } from '@shared/kanban'

const notifyMock = vi.hoisted(() => vi.fn())
const openSettingsAtMock = vi.hoisted(() => vi.fn())

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notifyMock }))
vi.mock('@renderer/composables/openSettingsAt', () => ({ openSettingsAt: openSettingsAtMock }))
vi.mock('@renderer/composables/useKickoff', () => ({
  useKickoff: () => ({
    kickoff: vi.fn(),
    resolvePlacement: vi.fn(async () => ({ cwd: '/proj', reason: 'fafo', at: 0 }))
  })
}))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => true
}))

import { useChatSend } from '../useChatSend'

const CLAUDE = {
  id: 'claude-sonnet',
  label: 'Sonnet',
  brand: 'claude',
  model: 'claude-sonnet-4-6',
  cliCommand: 'claude',
  shell: 'bash',
  supportsResume: true
} as AgentConfig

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

function queued(id: string, text: string, parts?: ChatMessagePart[]): QueuedChatMessage {
  return {
    id,
    text,
    agentPrompt: text,
    displayContent: text,
    ...(parts ? { parts } : {}),
    queuedAt: '2026-12-28T00:00:00Z'
  }
}

describe('useChatSend pinned card assignment', () => {
  let h: ApiMock
  let toasts: ToastCall[]
  let removedToasts: Array<string | number>

  beforeEach(() => {
    notifyMock.mockClear()
    toasts = []
    removedToasts = []
    vi.stubGlobal('useToast', () => ({
      add: (t: ToastCall) => {
        toasts.push(t)
        return { id: `toast-${toasts.length}` }
      },
      remove: (id: string | number) => removedToasts.push(id)
    }))
    h = setupHarness()
    h.api.claudeStreamGetAgent = vi.fn(async () => null)
    h.api.claudeStreamStart = vi.fn(async () => {})
    h.api.claudeStreamSendUser = vi.fn(async () => true)
    h.api.gitHeadSha = vi.fn(async () => undefined)
    h.api.gitDiffNames = vi.fn(async () => [])

    const chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockImplementation(() => CLAUDE)
  })

  it('assigns an unassigned pinned card on submit and shows a toast with Undo', async () => {
    const chat = useChatStore()
    const convId = await chat.createConversation('Existing chat', { agentId: CLAUDE.id })
    h.api.taskClaimPinnedCard = vi.fn(
      async ({ conversationId, taskIds }): Promise<TaskWorktreeBinding> => ({
        taskId: taskIds[0],
        worktreeId: null,
        conversationId,
        createdAt: '2026-12-28T00:00:00Z'
      })
    )
    h.api.taskReleaseChatAssignment = vi.fn(async () => true)

    const { sendMessage } = useChatSend()
    await sendMessage(
      convId,
      queued('m1', 'work this card', [kanbanPart('task-1', 'Fix login', 'WS69-3')])
    )

    expect(h.api.taskClaimPinnedCard).toHaveBeenCalledWith({
      conversationId: convId,
      taskIds: ['task-1']
    })
    expect(toasts).toHaveLength(1)
    expect(toasts[0].title).toBe('Assigned to chat')
    expect(toasts[0].description).toBe('WS69-3: Fix login')
    const undo = toasts[0].actions?.find((a) => a.label === 'Undo')
    expect(undo).toBeDefined()

    undo!.onClick()
    await vi.waitFor(() =>
      expect(h.api.taskReleaseChatAssignment).toHaveBeenCalledWith({
        taskId: 'task-1',
        conversationId: convId
      })
    )
    expect(removedToasts).toEqual(['toast-1'])
  })

  it('assigns a pinned card on a brand-new chat after ensureConversation creates its id', async () => {
    const claimed: Array<{ conversationId: string; taskIds: string[] }> = []
    h.api.taskClaimPinnedCard = vi.fn(async (input) => {
      claimed.push(input)
      return {
        taskId: input.taskIds[0],
        worktreeId: null,
        conversationId: input.conversationId,
        createdAt: '2026-12-28T00:00:00Z'
      }
    })

    const { sendMessage } = useChatSend()
    await sendMessage(null, queued('m-new', 'start fresh', [kanbanPart('task-new', 'Brand new')]))

    expect(claimed).toHaveLength(1)
    expect(claimed[0].conversationId).toBeTruthy()
    expect(claimed[0].taskIds).toEqual(['task-new'])
    expect(toasts).toHaveLength(1)
    expect(toasts[0].description).toBe('Brand new')
  })

  it('passes multiple pinned cards in pin order and names the card main chose', async () => {
    const chat = useChatStore()
    const convId = await chat.createConversation('Multi-pin', { agentId: CLAUDE.id })
    h.api.taskClaimPinnedCard = vi.fn(async ({ conversationId }) => ({
      taskId: 'task-2',
      worktreeId: null,
      conversationId,
      createdAt: '2026-12-28T00:00:00Z'
    }))

    const { sendMessage } = useChatSend()
    await sendMessage(
      convId,
      queued('m-multi', 'check these', [
        { type: 'context-card', cardType: 'file', title: 'notes.md', summary: '10 lines' },
        kanbanPart('task-1', 'Already taken'),
        kanbanPart('task-2', 'First eligible', 'WS69-3'),
        kanbanPart('task-3', 'Second eligible')
      ])
    )

    expect(h.api.taskClaimPinnedCard).toHaveBeenCalledWith({
      conversationId: convId,
      taskIds: ['task-1', 'task-2', 'task-3']
    })
    expect(toasts).toHaveLength(1)
    expect(toasts[0].description).toBe('WS69-3: First eligible')
  })

  it('shows no toast when main declines to bind (ineligible card or chat)', async () => {
    const chat = useChatStore()
    const convId = await chat.createConversation('Busy chat', { agentId: CLAUDE.id })
    h.api.taskClaimPinnedCard = vi.fn(async () => null)

    const { sendMessage } = useChatSend()
    await sendMessage(convId, queued('m-noop', 'ask', [kanbanPart('task-taken', 'Taken')]))

    expect(h.api.taskClaimPinnedCard).toHaveBeenCalledOnce()
    expect(toasts).toHaveLength(0)
  })

  it('assigns a queued message when it is sent, not when it is queued', async () => {
    const chat = useChatStore()
    const convId = await chat.createConversation('Streaming chat', { agentId: CLAUDE.id })
    // Simulate a turn in flight so sendOrQueue enqueues instead of sending.
    chat.startAgentMessage('stream:' + convId, CLAUDE.label)

    h.api.taskClaimPinnedCard = vi.fn(async ({ conversationId, taskIds }) => ({
      taskId: taskIds[0],
      worktreeId: null,
      conversationId,
      createdAt: '2026-12-28T00:00:00Z'
    }))

    const { sendOrQueue, drainQueue } = useChatSend()
    await sendOrQueue(
      convId,
      queued('m-queued', 'next up', [kanbanPart('task-q', 'Queued card', 'WS69-3')])
    )

    // Still queued: must NOT claim yet.
    expect(h.api.taskClaimPinnedCard).not.toHaveBeenCalled()
    expect(toasts).toHaveLength(0)

    // Finish the running turn and drain the queue.
    chat.stopCurrentTurn(convId, { pauseQueue: false })
    await drainQueue(convId, { force: true })

    expect(h.api.taskClaimPinnedCard).toHaveBeenCalledWith({
      conversationId: convId,
      taskIds: ['task-q']
    })
    expect(toasts).toHaveLength(1)
    expect(toasts[0].description).toBe('WS69-3: Queued card')
  })
})
