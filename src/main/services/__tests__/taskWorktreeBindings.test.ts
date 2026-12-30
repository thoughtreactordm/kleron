import { describe, it, expect, beforeEach } from 'vitest'
import {
  bindWorktree,
  claimPinnedTask,
  unbindWorktree,
  listBindings,
  findByWorktreeId,
  findByConversationId,
  pruneBindings,
  type BindingStore
} from '../taskWorktreeBindings'
import type { TaskWorktreeBinding } from '../../../shared/kanban'

// An in-memory BindingStore that faithfully mirrors the SQLite store's
// observable behaviour: `task_id` is the primary key (upsert overwrites), and
// the ON CONFLICT clause preserves the original `created_at` on a re-bind.
class MemoryBindingStore implements BindingStore {
  private readonly map = new Map<string, TaskWorktreeBinding>()

  upsert(binding: TaskWorktreeBinding): void {
    const existing = this.map.get(binding.taskId)
    this.map.set(
      binding.taskId,
      existing ? { ...binding, createdAt: existing.createdAt } : { ...binding }
    )
  }

  remove(taskId: string): void {
    this.map.delete(taskId)
  }

  all(): TaskWorktreeBinding[] {
    return [...this.map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  byWorktreeId(worktreeId: string): TaskWorktreeBinding | null {
    return this.all().find((b) => b.worktreeId === worktreeId) ?? null
  }

  byConversationId(conversationId: string): TaskWorktreeBinding | null {
    // Most recent first, mirroring the SQLite store's `ORDER BY created_at DESC`.
    return [...this.all()].reverse().find((b) => b.conversationId === conversationId) ?? null
  }
}

describe('task↔worktree binding CRUD', () => {
  let store: MemoryBindingStore

  beforeEach(() => {
    store = new MemoryBindingStore()
  })

  it('creates and lists bindings', () => {
    bindWorktree(store, { taskId: 't1', worktreeId: 'wt-1', createdAt: '2026-06-01T00:00:00.000Z' })
    bindWorktree(store, {
      taskId: 't2',
      worktreeId: 'wt-2',
      conversationId: 'c2',
      createdAt: '2026-06-02T00:00:00.000Z'
    })

    const all = listBindings(store)
    expect(all).toHaveLength(2)
    expect(all[0]).toEqual({
      taskId: 't1',
      worktreeId: 'wt-1',
      conversationId: null,
      createdAt: '2026-06-01T00:00:00.000Z'
    })
    expect(all[1].conversationId).toBe('c2')
  })

  it('is idempotent: re-binding a task overwrites its worktree but keeps created_at', () => {
    bindWorktree(store, { taskId: 't1', worktreeId: 'wt-1', createdAt: '2026-06-01T00:00:00.000Z' })
    const rebound = bindWorktree(store, {
      taskId: 't1',
      worktreeId: 'wt-99',
      createdAt: '2026-06-05T00:00:00.000Z'
    })

    expect(rebound.worktreeId).toBe('wt-99')
    const all = listBindings(store)
    expect(all).toHaveLength(1)
    expect(all[0].worktreeId).toBe('wt-99')
    // Original bind timestamp is preserved on re-bind.
    expect(all[0].createdAt).toBe('2026-06-01T00:00:00.000Z')
  })

  it('unbinds a task, and unbinding a missing binding is a no-op', () => {
    bindWorktree(store, { taskId: 't1', worktreeId: 'wt-1', createdAt: '2026-06-01T00:00:00.000Z' })

    unbindWorktree(store, 't1')
    expect(listBindings(store)).toHaveLength(0)

    // No-op — must not throw.
    expect(() => unbindWorktree(store, 'does-not-exist')).not.toThrow()
    expect(listBindings(store)).toHaveLength(0)
  })

  it('looks up a binding by worktree id', () => {
    bindWorktree(store, { taskId: 't1', worktreeId: 'wt-1', createdAt: '2026-06-01T00:00:00.000Z' })
    bindWorktree(store, { taskId: 't2', worktreeId: 'wt-2', createdAt: '2026-06-02T00:00:00.000Z' })

    expect(findByWorktreeId(store, 'wt-2')?.taskId).toBe('t2')
    expect(findByWorktreeId(store, 'wt-missing')).toBeNull()
  })

  it('looks up a binding by kickoff conversation id, preferring the most recent', () => {
    bindWorktree(store, {
      taskId: 't1',
      worktreeId: 'wt-1',
      conversationId: 'c1',
      createdAt: '2026-06-01T00:00:00.000Z'
    })
    // A re-kickoff of the same card points a new conversation at a new worktree.
    bindWorktree(store, {
      taskId: 't2',
      worktreeId: 'wt-2',
      conversationId: 'c2',
      createdAt: '2026-06-02T00:00:00.000Z'
    })

    expect(findByConversationId(store, 'c1')?.taskId).toBe('t1')
    expect(findByConversationId(store, 'c2')?.taskId).toBe('t2')
    expect(findByConversationId(store, 'c-missing')).toBeNull()
  })

  it('prunes bindings whose worktree is no longer live, returning the pruned set', () => {
    bindWorktree(store, { taskId: 't1', worktreeId: 'wt-1', createdAt: '2026-06-01T00:00:00.000Z' })
    bindWorktree(store, { taskId: 't2', worktreeId: 'wt-2', createdAt: '2026-06-02T00:00:00.000Z' })
    bindWorktree(store, { taskId: 't3', worktreeId: 'wt-3', createdAt: '2026-06-03T00:00:00.000Z' })

    // Only wt-1 and wt-3 still exist on disk.
    const removed = pruneBindings(store, ['wt-1', 'wt-3'])

    expect(removed.map((b) => b.taskId)).toEqual(['t2'])
    expect(listBindings(store).map((b) => b.taskId)).toEqual(['t1', 't3'])
  })

  it('prunes everything when no worktrees are live', () => {
    bindWorktree(store, { taskId: 't1', worktreeId: 'wt-1', createdAt: '2026-06-01T00:00:00.000Z' })
    bindWorktree(store, { taskId: 't2', worktreeId: 'wt-2', createdAt: '2026-06-02T00:00:00.000Z' })

    const removed = pruneBindings(store, [])
    expect(removed).toHaveLength(2)
    expect(listBindings(store)).toHaveLength(0)
  })

  it('creates a chat-only checkout with a null worktree id (WS1-15)', () => {
    const binding = bindWorktree(store, {
      taskId: 't1',
      conversationId: 'chat-1',
      createdAt: '2026-06-01T00:00:00.000Z'
    })

    expect(binding.worktreeId).toBeNull()
    expect(binding.conversationId).toBe('chat-1')
    expect(findByConversationId(store, 'chat-1')?.taskId).toBe('t1')
    // A chat-only checkout is not a worktree, so it is never found by worktree id.
    expect(findByWorktreeId(store, 'wt-1')).toBeNull()
  })

  it('never prunes chat-only checkouts, even when no worktrees are live (WS1-15)', () => {
    bindWorktree(store, { taskId: 't1', worktreeId: 'wt-1', createdAt: '2026-06-01T00:00:00.000Z' })
    bindWorktree(store, {
      taskId: 't2',
      conversationId: 'chat-2',
      createdAt: '2026-06-02T00:00:00.000Z'
    })

    // No worktrees on disk: the worktree bind is pruned, the chat checkout survives.
    const removed = pruneBindings(store, [])

    expect(removed.map((b) => b.taskId)).toEqual(['t1'])
    expect(listBindings(store).map((b) => b.taskId)).toEqual(['t2'])
  })

  describe('claimPinnedTask', () => {
    it('assigns an unassigned pinned card as a chat-only checkout', () => {
      const binding = claimPinnedTask(store, {
        conversationId: 'chat-1',
        taskIds: ['t1'],
        createdAt: '2026-06-01T00:00:00.000Z'
      })

      expect(binding).toEqual({
        taskId: 't1',
        worktreeId: null,
        conversationId: 'chat-1',
        createdAt: '2026-06-01T00:00:00.000Z'
      })
      expect(findByConversationId(store, 'chat-1')?.taskId).toBe('t1')
    })

    it('leaves a card bound to another chat alone', () => {
      bindWorktree(store, {
        taskId: 't1',
        worktreeId: null,
        conversationId: 'chat-other',
        createdAt: '2026-06-01T00:00:00.000Z'
      })

      const binding = claimPinnedTask(store, {
        conversationId: 'chat-1',
        taskIds: ['t1'],
        createdAt: '2026-06-02T00:00:00.000Z'
      })

      expect(binding).toBeNull()
      expect(findByConversationId(store, 'chat-other')?.taskId).toBe('t1')
      expect(findByConversationId(store, 'chat-1')).toBeNull()
    })

    it('leaves a card bound to a worktree alone (with or without a conversation)', () => {
      bindWorktree(store, {
        taskId: 't1',
        worktreeId: 'wt-1',
        conversationId: null,
        createdAt: '2026-06-01T00:00:00.000Z'
      })
      bindWorktree(store, {
        taskId: 't2',
        worktreeId: 'wt-2',
        conversationId: 'chat-other',
        createdAt: '2026-06-01T00:00:00.000Z'
      })

      const binding = claimPinnedTask(store, {
        conversationId: 'chat-1',
        taskIds: ['t1', 't2'],
        createdAt: '2026-06-02T00:00:00.000Z'
      })

      expect(binding).toBeNull()
      expect(findByWorktreeId(store, 'wt-1')?.conversationId).toBeNull()
      expect(findByWorktreeId(store, 'wt-2')?.conversationId).toBe('chat-other')
    })

    it('leaves a chat that already has a card alone', () => {
      bindWorktree(store, {
        taskId: 't-existing',
        worktreeId: null,
        conversationId: 'chat-1',
        createdAt: '2026-06-01T00:00:00.000Z'
      })

      const binding = claimPinnedTask(store, {
        conversationId: 'chat-1',
        taskIds: ['t-new'],
        createdAt: '2026-06-02T00:00:00.000Z'
      })

      expect(binding).toBeNull()
      expect(listBindings(store).map((b) => b.taskId)).toEqual(['t-existing'])
    })

    it('with several pins, assigns only the first eligible card', () => {
      bindWorktree(store, {
        taskId: 't-other-chat',
        worktreeId: null,
        conversationId: 'chat-other',
        createdAt: '2026-06-01T00:00:00.000Z'
      })
      bindWorktree(store, {
        taskId: 't-worktree',
        worktreeId: 'wt-1',
        conversationId: null,
        createdAt: '2026-06-01T00:00:00.000Z'
      })

      const binding = claimPinnedTask(store, {
        conversationId: 'chat-1',
        taskIds: ['t-other-chat', 't-worktree', 't-first-free', 't-second-free'],
        createdAt: '2026-06-02T00:00:00.000Z'
      })

      expect(binding?.taskId).toBe('t-first-free')
      expect(binding?.conversationId).toBe('chat-1')
      expect(binding?.worktreeId).toBeNull()
      expect(listBindings(store).map((b) => b.taskId)).toEqual([
        't-other-chat',
        't-worktree',
        't-first-free'
      ])
    })
  })
})
