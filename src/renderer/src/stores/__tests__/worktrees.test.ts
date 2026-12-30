import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useWorktreesStore, worktreeStoreKey } from '../worktrees'
import { useAppStore } from '../app'
import { useChatStore } from '../chat'
import { useChatRoutingStore } from '../chat/routing'
import { useTaskBindingsStore } from '../taskBindings'
import type { WorktreeInfo } from '../../types/worktree'
import type { BackgroundTask, PermissionRequest } from '@shared/streamEvents'
import type { Project } from '../../types'

// Apply/Discard refresh the Git panel; the real git store polls IPC on creation.
vi.mock('../git', () => ({ useGitStore: () => ({ refresh: vi.fn(async () => {}) }) }))

// The task-bindings store (consulted to skip card worktrees) toasts on setup.
beforeEach(() => {
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
})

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

  it('removes a worktree of a space that was hidden while its folder was deleted', () => {
    store.add(wt({ id: 'wt-a' }))
    store.add(wt({ id: 'wt-b', path: '/proj/.claude/worktrees/wt-b' }))
    store.updateStatus('wt-a', 'discarding')
    store.stashFor('space:/proj')

    store.remove('wt-a')

    store.restoreFor('space:/proj')
    expect(store.worktrees.map((w) => w.id)).toEqual(['wt-b'])
  })

  it('persists worktrees to electron-store on add, under the folder’s own key (WS31-1)', async () => {
    store.add(wt({ id: 'wt-a', path: '/proj/.claude/worktrees/wt-a', conversationId: 'conv-1' }))
    // persist() is fire-and-forget; let it settle.
    await new Promise((r) => setTimeout(r))

    // Slimmed renderer-owned metadata only; id/branch come back from git.
    expect(chat.api.storeSet).toHaveBeenCalledWith(
      worktreeStoreKey('/proj'),
      expect.arrayContaining([
        expect.objectContaining({ path: '/proj/.claude/worktrees/wt-a', conversationId: 'conv-1' })
      ])
    )
    const written = (chat.api.storeSet as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === worktreeStoreKey('/proj')
    )?.[1] as Array<Record<string, unknown>>
    expect(written[0]).not.toHaveProperty('terminalId')
    expect(written[0]).not.toHaveProperty('createdAt')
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
    // Persisted as the legacy whole map: two worktrees with rich metadata. The migration splits it
    // into the per-folder key that hydrate then reads.
    const slim = (w: WorktreeInfo): Record<string, unknown> => ({
      path: w.path,
      status: w.status,
      agentLabel: w.agentLabel,
      conversationId: w.conversationId
    })
    const keep = wt({
      id: 'wt-keep',
      path: '/proj/.claude/worktrees/wt-keep',
      conversationId: 'conv-1'
    })
    const gone = wt({
      id: 'wt-gone',
      path: '/proj/.claude/worktrees/wt-gone',
      conversationId: 'conv-2'
    })
    ;(chat.api.storeGet as ReturnType<typeof vi.fn>).mockImplementation(async (key: string) =>
      key === 'worktrees.records' ? { '/proj': [keep, gone] } : [slim(keep), slim(gone)]
    )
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
    ;(chat.api.storeGet as ReturnType<typeof vi.fn>).mockImplementation(async (key: string) =>
      key === 'worktrees.records' ? {} : []
    )
    ;(chat.api.worktreeList as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'wt-orphan', branch: 'wt/orphan', path: '/proj/.claude/worktrees/wt-orphan' }
    ])

    await store.hydrate()

    expect(store.worktrees).toHaveLength(1)
    expect(store.worktrees[0].id).toBe('wt-orphan')
    expect(store.worktrees[0].conversationId).toBeUndefined()
  })

  it('keeps a chat’s worktree after its branch was renamed, whichever slashes git prints', async () => {
    const saved = 'C:\\proj\\.claude\\worktrees\\wt-a'
    ;(chat.api.storeGet as ReturnType<typeof vi.fn>).mockImplementation(async (key: string) =>
      key === 'worktrees.records'
        ? {}
        : [{ path: saved, status: 'running', agentLabel: 'Claude', conversationId: 'conv-1' }]
    )
    ;(chat.api.worktreeList as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'wt-a', branch: 'feat/renamed', path: 'C:/proj/.claude/worktrees/wt-a' }
    ])

    await store.hydrate()

    expect(chat.api.worktreeList).toHaveBeenCalledWith('/proj', [saved])
    expect(store.byConversationId('conv-1').map((w) => w.id)).toEqual(['wt-a'])
  })

  it('is a no-op when no project is open', async () => {
    useAppStore().currentProject = null
    await store.hydrate()
    expect(chat.api.worktreeList).not.toHaveBeenCalled()
    expect(store.worktrees).toEqual([])
  })
})

describe('worktrees store — chat changes', () => {
  let chat: ApiMock
  let store: ReturnType<typeof useWorktreesStore>
  const change = { path: 'a.txt', status: 'M', additions: 1, deletions: 0, patch: '' }

  beforeEach(() => {
    chat = setupHarness()
    openProject()
    store = useWorktreesStore()
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [change] }))
    chat.api.worktreeApplyToIndex = vi.fn(async () => ({ ok: true, files: [change] }))
    chat.api.worktreeDiscardChanges = vi.fn(async () => {})
    store.add(wt({ id: 'wt-a', path: '/proj/.claude/worktrees/wt-a', conversationId: 'conv-1' }))
  })

  it('loads a chat worktree’s changes, scoped to its owning folder', async () => {
    expect(await store.refreshConversationChanges('conv-1')).toEqual([change])
    expect(chat.api.worktreeChanges).toHaveBeenCalledWith('wt-a', '/proj')
    expect(store.changesForConversation('conv-1')).toEqual([change])
    expect(store.changesForConversation('conv-2')).toEqual([])
  })

  it('leaves kanban-card worktrees to Merge', async () => {
    useTaskBindingsStore().bindings = [
      { taskId: 'T1', worktreeId: 'wt-a', conversationId: 'conv-1', createdAt: '' }
    ]
    expect(store.forConversation('conv-1')).toBeUndefined()
    expect(await store.refreshConversationChanges('conv-1')).toEqual([])
  })

  it('Apply removes the worktree and unbinds the chat on success', async () => {
    const chatStore = useChatStore()
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')

    const result = await store.applyForConversation('conv-1')

    expect(result.ok).toBe(true)
    expect(store.byId('wt-a')).toBeUndefined()
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBeUndefined()
  })

  it('Apply keeps the worktree and its binding when new changes came in meanwhile', async () => {
    const late = { ...change, path: 'late.txt', status: 'A' }
    chat.api.worktreeApplyToIndex = vi.fn(async () => ({
      ok: true,
      files: [change],
      kept: { reason: 'new-changes' }
    }))
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [late] }))
    const chatStore = useChatStore()
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')

    await store.applyForConversation('conv-1')

    expect(store.byId('wt-a')).toBeDefined()
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBe('wt-a')
    await vi.waitFor(() => expect(store.changesForConversation('conv-1')).toEqual([late]))
  })

  it('a refused Apply keeps the worktree and its binding', async () => {
    chat.api.worktreeApplyToIndex = vi.fn(async () => ({
      ok: false,
      reason: 'conflict',
      files: ['a.txt'],
      error: 'conflict'
    }))
    const chatStore = useChatStore()
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')

    const result = await store.applyForConversation('conv-1')

    expect(result).toMatchObject({ ok: false, files: ['a.txt'] })
    expect(store.byId('wt-a')).toBeDefined()
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBe('wt-a')
  })

  it('Discard removes the worktree', async () => {
    await store.discardForConversation('conv-1')
    expect(chat.api.worktreeDiscardChanges).toHaveBeenCalledWith('wt-a', '/proj')
    expect(store.byId('wt-a')).toBeUndefined()
  })

  it('prunes a missing worktree and drops cached changes on refresh', async () => {
    const chatStore = useChatStore()
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')
    // Seed cached changes so we verify stale cache is cleared rather than returned.
    expect(await store.refreshConversationChanges('conv-1')).toEqual([change])

    chat.api.worktreeChanges = vi.fn(async () => ({ files: [], missing: true }))

    expect(await store.refreshConversationChanges('conv-1')).toEqual([])
    expect(store.byId('wt-a')).toBeUndefined()
    expect(store.changesForConversation('conv-1')).toEqual([])
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBeUndefined()
  })

  it('learns a renamed branch on the next refresh', async () => {
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [change], branch: 'feat/renamed' }))
    await store.refreshConversationChanges('conv-1')
    expect(store.forConversation('conv-1')?.branch).toBe('feat/renamed')
  })

  it('keeps a missing worktree while a turn runs, and prunes it on the refresh after', async () => {
    const chatStore = useChatStore()
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')
    expect(await store.refreshConversationChanges('conv-1')).toEqual([change])
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [], missing: true }))

    useChatRoutingStore().setTurnCheck((convId) => convId === 'conv-1')
    expect(await store.refreshConversationChanges('conv-1')).toEqual([change])
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBe('wt-a')

    useChatRoutingStore().setTurnCheck(() => false)
    expect(await store.refreshConversationChanges('conv-1')).toEqual([])
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBeUndefined()
  })

  const chatWithTurn = (): ReturnType<typeof useChatStore> => {
    const chatStore = useChatStore()
    // Loads the thread, so the binding has a session to live on.
    chatStore.ensureConvState('conv-1').backgroundWaitTasks = []
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')
    chatStore.markPersistentStream('conv-1')
    return chatStore
  }
  const parkedOn = [
    { id: 'cmd-1', label: 'npm test', startedAt: 0, status: 'running' }
  ] as BackgroundTask[]

  it('keeps a missing worktree while a turn waits on background work', async () => {
    const chatStore = chatWithTurn()
    chatStore.ensureConvState('conv-1').backgroundWaitTasks = parkedOn
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [], missing: true }))

    await store.refreshConversationChanges('conv-1')
    expect(store.byId('wt-a')).toBeDefined()
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBe('wt-a')
    expect(chat.api.claudeStreamEnd).not.toHaveBeenCalled()

    chatStore.ensureConvState('conv-1').backgroundWaitTasks = []
    await store.refreshConversationChanges('conv-1')
    expect(store.byId('wt-a')).toBeUndefined()
    expect(chat.api.claudeStreamEnd).toHaveBeenCalledWith('conv-1', 'worktree-lost')
  })

  it('keeps a missing worktree while a permission waits for an answer', async () => {
    const chatStore = chatWithTurn()
    chatStore.ingestPermissionRequest('stream:conv-1', {
      requestId: 'r1',
      toolName: 'Bash',
      toolInput: { command: 'ls' }
    } as PermissionRequest)
    expect(chatStore.getPermissionsFor('conv-1')).toHaveLength(1)
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [], missing: true }))

    await store.refreshConversationChanges('conv-1')
    expect(store.byId('wt-a')).toBeDefined()
    expect(chat.api.claudeStreamEnd).not.toHaveBeenCalled()
  })

  it('drops the unbind when the worktree is back by the end of the turn', async () => {
    const chatStore = chatWithTurn()
    chatStore.ensureConvState('conv-1').backgroundWaitTasks = parkedOn
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [], missing: true }))
    await store.refreshConversationChanges('conv-1')

    chatStore.ensureConvState('conv-1').backgroundWaitTasks = []
    chat.api.worktreeChanges = vi.fn(async () => ({ files: [change] }))
    expect(await store.refreshConversationChanges('conv-1')).toEqual([change])
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBe('wt-a')
    expect(chat.api.claudeStreamEnd).not.toHaveBeenCalled()
  })

  it('prunes a missing worktree when worktreeChanges throws no longer exists', async () => {
    const chatStore = useChatStore()
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')
    expect(await store.refreshConversationChanges('conv-1')).toEqual([change])

    chat.api.worktreeChanges = vi.fn(async () => {
      throw new Error('Worktree wt-a no longer exists.')
    })

    expect(await store.refreshConversationChanges('conv-1')).toEqual([])
    expect(store.byId('wt-a')).toBeUndefined()
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBeUndefined()
  })

  it('Discard forgets the worktree cleanly when main reports it no longer exists', async () => {
    const chatStore = useChatStore()
    chatStore.bindChatWorktree('wt-a', '/proj/.claude/worktrees/wt-a', 'claude', 'conv-1')
    chat.api.worktreeDiscardChanges = vi.fn(async () => {
      throw new Error('Worktree wt-a no longer exists.')
    })

    await expect(store.discardForConversation('conv-1')).resolves.toBe(undefined)
    expect(store.byId('wt-a')).toBeUndefined()
    expect(chatStore.getChatSessionFor('conv-1').worktreeId).toBeUndefined()
  })
})

describe('worktrees store — WS31-1 persistence', () => {
  let chat: ApiMock
  let store: ReturnType<typeof useWorktreesStore>
  const CAP = 64 * 1024

  beforeEach(() => {
    chat = setupHarness()
    openProject()
    store = useWorktreesStore()
  })

  function fakeStore(initial: Record<string, unknown>): Map<string, unknown> {
    const data = new Map(Object.entries(initial))
    ;(chat.api.storeGet as ReturnType<typeof vi.fn>).mockImplementation(
      async (key: string) => data.get(key) ?? null
    )
    ;(chat.api.storeSet as ReturnType<typeof vi.fn>).mockImplementation(
      async (key: string, value: unknown) => {
        // Mirror main's per-value cap (storeHandlers.assertValueSize).
        if (new TextEncoder().encode(JSON.stringify(value)).length > CAP) {
          throw new Error('Store value exceeds maximum size (64 KB)')
        }
        data.set(key, value)
      }
    )
    return data
  }

  it('splits the legacy map into per-folder keys and clears the legacy key', async () => {
    const data = fakeStore({
      'worktrees.records': {
        '/proj': [wt({ id: 'wt-a', path: '/proj/.claude/worktrees/wt-a', conversationId: 'c1' })]
      }
    })
    await store.migrateLegacyRecords()
    const key = worktreeStoreKey('/proj')
    expect(data.get(key)).toEqual([
      expect.objectContaining({ path: '/proj/.claude/worktrees/wt-a', conversationId: 'c1' })
    ])
    expect(data.get('worktrees.records')).toEqual({})
  })

  it('prunes a bucket whose folder is gone, keeps one main cannot judge', async () => {
    const data = fakeStore({
      'worktrees.records': {
        '/gone': [wt({ id: 'wt-g', path: '/gone/.claude/worktrees/wt-g' })],
        '/elsewhere': [wt({ id: 'wt-e', path: '/elsewhere/.claude/worktrees/wt-e' })]
      }
    })
    ;(chat.api.fsExists as ReturnType<typeof vi.fn>).mockImplementation(async (p: string) =>
      p === '/gone' ? { exists: false } : { exists: false, reason: 'outside-workspace' }
    )
    await store.migrateLegacyRecords()
    expect(data.has(worktreeStoreKey('/gone'))).toBe(false)
    expect(data.has(worktreeStoreKey('/elsewhere'))).toBe(true)
    expect(data.get('worktrees.records')).toEqual({})
  })

  it('keeps a folder’s records when git cannot read the folder', async () => {
    fakeStore({})
    ;(chat.api.worktreeList as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    await store.hydrate()
    const folderWrites = (chat.api.storeSet as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c) => c[0] === worktreeStoreKey('/proj')
    )
    expect(folderWrites).toEqual([])
  })

  it('keeps chat bindings when the space is left before git has listed its worktrees', async () => {
    const path = '/proj/.claude/worktrees/wt-a'
    const key = worktreeStoreKey('/proj')
    const record = { path, status: 'running', agentLabel: 'Claude', conversationId: 'conv-1' }
    const data = fakeStore({ [key]: [record] })
    let listed!: (live: unknown[]) => void
    ;(chat.api.worktreeList as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((resolve) => (listed = resolve))
    )

    const hydrating = store.hydrate()
    await vi.waitFor(() => expect(chat.api.worktreeList).toHaveBeenCalled())
    store.stashFor('space:/proj')
    await new Promise((r) => setTimeout(r))
    listed([{ id: 'wt-a', branch: 'wt/a', path }])
    await hydrating

    expect(data.get(key)).toEqual([record])
  })

  it('recovers from an over-cap legacy value instead of failing forever', async () => {
    // Realistic path lengths (this repo's shape) put 255 full records over cap.
    const many = Array.from({ length: 255 }, (_, i) =>
      wt({
        id: `wt-${i}`,
        branch: `ws31/feature-branch-${i}`,
        path: `C:/Users/dev/Documents/Software Dev/Workspace/kleron/.claude/worktrees/wt-${i}`,
        terminalId: `stream:conv-${i}`,
        conversationId: `conv-${i}`
      })
    )
    expect(new TextEncoder().encode(JSON.stringify({ '/proj': many })).length).toBeGreaterThan(CAP)
    const data = fakeStore({ 'worktrees.records': { '/proj': many } })
    ;(chat.api.worktreeList as ReturnType<typeof vi.fn>).mockResolvedValue(
      many.map((w) => ({ id: w.id, branch: w.branch, path: w.path }))
    )
    await store.hydrate()
    expect(store.worktrees).toHaveLength(255)
    expect(data.get('worktrees.records')).toEqual({})
    const written = data.get(worktreeStoreKey('/proj')) as unknown[]
    expect(new TextEncoder().encode(JSON.stringify(written)).length).toBeLessThan(CAP)
  })

  it('fits 255 slimmed records under the per-key cap where full records cannot', () => {
    const full = Array.from({ length: 255 }, (_, i) =>
      wt({
        id: `wt-${i}`,
        branch: `ws31/feature-branch-${i}`,
        path: `C:/Users/dev/Documents/Software Dev/Workspace/kleron/.claude/worktrees/wt-${i}`,
        terminalId: `stream:conv-${i}`,
        conversationId: `conv-${i}`
      })
    )
    const slim = full.map((w) => ({
      path: w.path,
      status: w.status,
      agentLabel: w.agentLabel,
      conversationId: w.conversationId
    }))
    expect(new TextEncoder().encode(JSON.stringify(full)).length).toBeGreaterThan(CAP)
    expect(new TextEncoder().encode(JSON.stringify(slim)).length).toBeLessThan(CAP)
  })

  it('deduplicates concurrent hydrate() + persist() when legacy records exist', async () => {
    const data = fakeStore({
      'worktrees.records': {
        '/proj': [
          wt({
            id: 'wt-stale',
            path: '/proj/.claude/worktrees/wt-stale',
            conversationId: 'c-stale'
          })
        ]
      }
    })
    const getSpy = chat.api.storeGet as ReturnType<typeof vi.fn>
    chat.api.worktreeList = vi.fn(async () => [
      { path: '/proj/.claude/worktrees/wt-fresh', branch: 'wt/fresh', isMain: false }
    ])
    store.worktrees = [
      wt({ id: 'wt-fresh', path: '/proj/.claude/worktrees/wt-fresh', conversationId: 'c-fresh' })
    ]

    // Trigger both hydrate and persist concurrently (persist is fire-and-forget)
    const hydratePromise = store.hydrate()
    store.persist()
    await hydratePromise
    await new Promise((r) => setTimeout(r, 0))

    const legacyReads = getSpy.mock.calls.filter(([k]) => k === 'worktrees.records')
    expect(legacyReads).toHaveLength(1)

    // Verify that fresh persisted data is NOT overwritten by stale legacy records
    const key = worktreeStoreKey('/proj')
    expect(data.get(key)).toEqual([
      expect.objectContaining({
        path: '/proj/.claude/worktrees/wt-fresh',
        conversationId: 'c-fresh'
      })
    ])
  })

  it('handles partial migration failure correctly', async () => {
    const data = fakeStore({
      'worktrees.records': {
        '/proj': [wt({ id: 'wt-a', path: '/proj/.claude/worktrees/wt-a', conversationId: 'c1' })],
        '/folderB': [
          wt({ id: 'wt-b', path: '/folderB/.claude/worktrees/wt-b', conversationId: 'c2' })
        ]
      }
    })

    // Mock storeSet to fail only for folderB's key (write directly to `data` to avoid recursion)
    ;(chat.api.storeSet as ReturnType<typeof vi.fn>).mockImplementation(
      async (key: string, value: unknown) => {
        if (key === worktreeStoreKey('/folderB')) {
          throw new Error('Migration failed for folderB')
        }
        data.set(key, value)
        return { ok: true }
      }
    )

    await store.migrateLegacyRecords()

    // folderA ('/proj') was migrated and removed from the legacy key; only folderB remains
    expect(data.has(worktreeStoreKey('/proj'))).toBe(true)
    expect(data.get('worktrees.records')).toEqual({
      '/folderB': [
        wt({ id: 'wt-b', path: '/folderB/.claude/worktrees/wt-b', conversationId: 'c2' })
      ]
    })

    // Now update '/proj' records in memory and persist; stale legacy data must not overwrite it
    store.worktrees = [
      wt({
        id: 'wt-a-updated',
        path: '/proj/.claude/worktrees/wt-a-updated',
        conversationId: 'c1-updated'
      })
    ]
    store.persist()
    await new Promise((r) => setTimeout(r, 0))

    expect(data.get(worktreeStoreKey('/proj'))).toEqual([
      expect.objectContaining({
        path: '/proj/.claude/worktrees/wt-a-updated',
        conversationId: 'c1-updated'
      })
    ])
    expect(data.get('worktrees.records')).toEqual({
      '/folderB': [
        wt({ id: 'wt-b', path: '/folderB/.claude/worktrees/wt-b', conversationId: 'c2' })
      ]
    })
  })
})

describe('worktreeStoreKey platform casing', () => {
  it('keeps POSIX case-distinct folders on distinct keys', () => {
    // Linux filesystems are case-sensitive: /home/u/Proj and /home/u/proj
    // are different folders and must not share persisted records.
    expect(worktreeStoreKey('/home/u/Proj')).not.toBe(worktreeStoreKey('/home/u/proj'))
    expect(worktreeStoreKey('/home/u/proj')).toBe(worktreeStoreKey('/home/u/proj/'))
  })

  it('folds case and separators for Windows-style paths', () => {
    expect(worktreeStoreKey('C:\\Users\\Me\\Proj')).toBe(worktreeStoreKey('c:\\users\\me\\proj\\'))
    expect(worktreeStoreKey('C:\\Users\\Me\\Proj')).toBe(worktreeStoreKey('C:/Users/me/proj'))
  })
})
