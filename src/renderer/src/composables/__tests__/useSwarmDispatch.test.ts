import { describe, expect, it, vi } from 'vitest'
import type { AgentRun, AgentRunStatus } from '@shared/agents/run'
import type { KanbanCard } from '@shared/kanban'
import type { AgentConfig } from '@renderer/types'
import { createSwarmDispatchController } from '../useSwarmDispatch'

function makeCard(index: number): KanbanCard {
  return {
    taskId: `TASK-${index}`,
    title: `Task ${index}`,
    status: 'todo',
    priority: 'none',
    labels: [],
    created: '2026-06-01T00:00:00Z',
    updated: '2026-06-01T00:00:00Z',
    order: index,
    body: '',
    extra: {}
  }
}

function makeRun(conversationId: string, status: AgentRunStatus): AgentRun {
  return {
    conversationId,
    terminalId: `stream:${conversationId}`,
    model: 'claude-sonnet-4-6',
    agentLabel: 'Claude',
    title: conversationId,
    status,
    branch: 'wt/test',
    costUsd: 0,
    turnCount: 0,
    filesChanged: 0,
    startedAt: '2026-06-01T00:00:00Z',
    updatedAt: '2026-06-01T00:00:00Z'
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('createSwarmDispatchController', () => {
  const agent = { id: 'claude-sonnet', label: 'Claude Sonnet', brand: 'claude' } as AgentConfig

  it('dispatches up to the cap and backfills slots on failure and completion', async () => {
    const kickoffCard = vi.fn(async (entry: { card: KanbanCard }) => {
      const index = entry.card.taskId.split('-')[1]
      return {
        status: 'started' as const,
        conversationId: `conv-${index}`,
        terminalId: `stream:conv-${index}`,
        worktreeId: `wt-${index}`
      }
    })

    const controller = createSwarmDispatchController({
      getConcurrency: () => 3,
      kickoffCard,
      stopConversation: vi.fn()
    })

    const added = controller.enqueueCards(
      [makeCard(1), makeCard(2), makeCard(3), makeCard(4), makeCard(5)],
      agent,
      null
    )

    expect(added).toBe(5)
    expect(kickoffCard).toHaveBeenCalledTimes(3)
    expect(controller.activeEntries.value).toHaveLength(3)
    expect(controller.queuedEntries.value).toHaveLength(2)

    await flushMicrotasks()

    controller.syncRuns([
      makeRun('conv-1', 'running'),
      makeRun('conv-2', 'error'),
      makeRun('conv-3', 'running')
    ])

    expect(kickoffCard).toHaveBeenCalledTimes(4)
    expect(controller.activeEntries.value).toHaveLength(3)
    expect(controller.queuedEntries.value).toHaveLength(1)

    await flushMicrotasks()

    controller.syncRuns([
      makeRun('conv-1', 'idle'),
      makeRun('conv-3', 'running'),
      makeRun('conv-4', 'running')
    ])

    expect(kickoffCard).toHaveBeenCalledTimes(5)
    expect(controller.activeEntries.value).toHaveLength(3)
    expect(controller.queuedEntries.value).toHaveLength(0)
  })

  it('cancels active entries and skips queued ones', async () => {
    const stopConversation = vi.fn()
    const kickoffCard = vi.fn(async (entry: { card: KanbanCard }) => {
      const index = entry.card.taskId.split('-')[1]
      return {
        status: 'started' as const,
        conversationId: `conv-${index}`,
        terminalId: `stream:conv-${index}`,
        worktreeId: `wt-${index}`
      }
    })

    const controller = createSwarmDispatchController({
      getConcurrency: () => 2,
      kickoffCard,
      stopConversation
    })

    controller.enqueueCards([makeCard(1), makeCard(2), makeCard(3)], agent, null)
    await flushMicrotasks()

    const queuedId = controller.queuedEntries.value[0]?.id
    expect(queuedId).toBeTruthy()
    expect(controller.skipEntry(queuedId as string)).toBe(true)
    expect(controller.queuedEntries.value).toHaveLength(0)

    const activeId = controller.activeEntries.value[0]?.id
    expect(activeId).toBeTruthy()
    expect(controller.cancelEntry(activeId as string)).toBe(true)
    expect(stopConversation).toHaveBeenCalledWith('conv-1')
    expect(controller.activeEntries.value).toHaveLength(1)
  })
})
