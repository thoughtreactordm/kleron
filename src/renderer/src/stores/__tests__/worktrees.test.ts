import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useWorktreesStore } from '../worktrees'
import { useAppStore } from '../app'
import type { WorktreeInfo } from '../../types/worktree'
import type { Project } from '../../types'

// ---------------------------------------------------------------------------
// B5: worktree ↔ conversation binding + hydration on project open.
// ---------------------------------------------------------------------------

function wt(overrides: Partial<WorktreeInfo>): WorktreeInfo {
  return {
    id: 'wt-1',
    branch: 'wt/1',
    path: '/proj/.claude/worktrees/wt-1',
    status: 'running',
    agentLabel: 'Claude',
    terminalId: 'stream:c1',
    createdAt: '2026-06-01T00:00:00Z',
    ...overrides
  }
}

function openProject(path = '/proj'): void {
  const appStore = useAppStore()
  appStore.currentProject = { path, name: 'proj' } as Project
}

describe('worktrees store — conversation binding', () => {
  let chat: ApiMock
  let store: ReturnType<typeof useWorktreesStore>

  beforeEach(() => {
    chat = setupHarness()
    openProject()
    store = useWorktreesStore()
  })

  it('byConversationId returns the worktrees owned by a conversation', () => {
    store.add(wt({ id: 'wt-a', path: '/proj/.claude/worktrees/wt-a', conversationId: 'conv-1' }))
    store.add(wt({ id: 'wt-b', path: '/proj/.claude/worktrees/wt-b', conversationId: 'conv-2' }))

    expect(store.byConversationId('conv-1').map((w) => w.id)).toEqual(['wt-a'])
    expect(store.byConversationId('conv-2').map((w) => w.id)).toEqual(['wt-b'])
    expect(store.byConversationId('conv-missing')).toEqual([])
  })

  it('persists worktrees to electron-store on add, keyed by project path', async () => {
    store.add(wt({ id: 'wt-a', path: '/proj/.claude/worktrees/wt-a', conversationId: 'conv-1' }))
    // persist() is fire-and-forget (readPersisted → storeSet); let it settle.
    await new Promise((r) => setTimeout(r))

    expect(chat.api.storeSet).toHaveBeenCalledWith(
      'worktrees.records',
      expect.objectContaining({
        '/proj': expect.arrayContaining([expect.objectContaining({ id: 'wt-a' })])
      })
    )
  })
})

describe('worktrees store — hydrate on project open', () => {
  let chat: ApiMock
  let store: ReturnType<typeof useWorktreesStore>

  beforeEach(() => {
    chat = setupHarness()
    openProject()
    store = useWorktreesStore()
  })

  it('reconciles persisted metadata against the live git worktree list', async () => {
    // Persisted: two worktrees with rich metadata (conversationId, agentLabel).
    ;(chat.api.storeGet as ReturnType<typeof vi.fn>).mockResolvedValue({
      '/proj': [
        wt({ id: 'wt-keep', path: '/proj/.claude/worktrees/wt-keep', conversationId: 'conv-1' }),
        wt({ id: 'wt-gone', path: '/proj/.claude/worktrees/wt-gone', conversationId: 'conv-2' })
      ]
    })
    // git only still tracks wt-keep (wt-gone was merged/discarded).
    ;(chat.api.worktreeList as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'wt-keep', branch: 'wt/keep', path: '/proj/.claude/worktrees/wt-keep' }
    ])

    await store.hydrate()

    expect(store.worktrees.map((w) => w.id)).toEqual(['wt-keep'])
    // Rich metadata survived the round-trip.
    expect(store.byConversationId('conv-1').map((w) => w.id)).toEqual(['wt-keep'])
    expect(store.byConversationId('conv-2')).toEqual([])
  })

  it('adds live git worktrees that have no persisted record as bare entries', async () => {
    ;(chat.api.storeGet as ReturnType<typeof vi.fn>).mockResolvedValue({})
    ;(chat.api.worktreeList as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'wt-orphan', branch: 'wt/orphan', path: '/proj/.claude/worktrees/wt-orphan' }
    ])

    await store.hydrate()

    expect(store.worktrees).toHaveLength(1)
    expect(store.worktrees[0].id).toBe('wt-orphan')
    expect(store.worktrees[0].conversationId).toBeUndefined()
  })

  it('is a no-op when no project is open', async () => {
    useAppStore().currentProject = null
    await store.hydrate()
    expect(chat.api.worktreeList).not.toHaveBeenCalled()
    expect(store.worktrees).toEqual([])
  })
})
