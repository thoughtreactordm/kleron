import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useWorktreeActions } from '../../composables/useWorktreeActions'
import { useWorktreesStore } from '../worktrees'
import { useGitStore } from '../git'
import { useTerminalStore } from '../terminal'
import { useSettingsStore } from '../settings'
import { useAppStore } from '../app'
import { useCodeStore } from '../code'
import { useChatStore } from '../chat'
import { useReviewStore } from '../reviewStore'
import type { WorktreeInfo } from '../../types/worktree'

// Worktree ops on run cards act on the correct worktree (Merge and Delete), Preview launches the
// right session, and the action surface exists only for worktree-isolated runs: FAFO runs expose
// none, gated by the card's `byConversationId(convId)[0]` lookup.

function worktree(convId: string, overrides: Partial<WorktreeInfo> = {}): WorktreeInfo {
  return {
    id: `wt-${convId}`,
    branch: `wt/${convId}`,
    path: `/tmp/${convId}`,
    status: 'running',
    agentLabel: 'Claude',
    terminalId: 'stream:' + convId,
    conversationId: convId,
    createdAt: '2026-06-01T00:00:00Z',
    ...overrides
  }
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('useWorktreeActions — worktree ops for run cards (C4)', () => {
  let mock: ApiMock
  let toasts: Array<{ title: string; description?: string }>

  beforeEach(() => {
    mock = setupHarness()
    toasts = []
    vi.stubGlobal('useToast', () => ({ add: (t: (typeof toasts)[number]) => toasts.push(t) }))
    // The harness window.api lacks worktree merge, discard and diff, so they are added here.
    const api = mock.api as Record<string, unknown>
    api.worktreeMerge = vi.fn(async () => ({ success: true, merged: true }))
    api.worktreeDiscard = vi.fn(async () => {})
    // gitStore.refresh hits IPC we don't care about here — neutralize it.
    vi.spyOn(useGitStore(), 'refresh').mockResolvedValue(undefined as never)
  })

  it('merges the correct worktree branch/path and removes it on success', async () => {
    const wts = useWorktreesStore()
    const wt = worktree('conv-a')
    wts.add(wt)

    await useWorktreeActions().mergeWorktree(wt)

    expect(window.api.worktreeMerge).toHaveBeenCalledWith(wt.branch, wt.path)
    // Main cleaned it up, so it only leaves the store. Discard would force-delete it.
    expect(window.api.worktreeDiscard).not.toHaveBeenCalled()
    expect(wts.byId(wt.id)).toBeUndefined()
    expect(toasts).toMatchObject([{ title: 'Worktree merged and cleaned up' }])
  })

  it.each([
    [true, 'Merged, but the worktree was kept'],
    [false, 'Nothing merged, and the worktree was kept']
  ])(
    'keeps the entry and says why when new changes came in (merged: %s)',
    async (merged, title) => {
      const wts = useWorktreesStore()
      ;(mock.api as Record<string, unknown>).worktreeMerge = vi.fn(async () => ({
        success: true,
        merged,
        kept: { reason: 'new-changes' }
      }))
      const wt = worktree('conv-kept')
      wts.add(wt)

      await useWorktreeActions().mergeWorktree(wt)

      expect(window.api.worktreeDiscard).not.toHaveBeenCalled()
      expect(wts.byId(wt.id)).toBeDefined()
      expect(toasts).toMatchObject([
        { title, description: expect.stringContaining('new changes that are not in your checkout') }
      ])
    }
  )

  it("passes on git's reason when it would not remove the worktree", async () => {
    ;(mock.api as Record<string, unknown>).worktreeMerge = vi.fn(async () => ({
      success: true,
      merged: true,
      kept: { reason: 'refused', detail: 'working trees containing submodules cannot be removed' }
    }))
    await useWorktreeActions().mergeWorktree(worktree('conv-refused'))
    expect(toasts[0].description).toContain('containing submodules cannot be removed')
  })

  it('names the worktree inside when that is why it was kept', async () => {
    ;(mock.api as Record<string, unknown>).worktreeMerge = vi.fn(async () => ({
      success: true,
      merged: true,
      kept: { reason: 'nested-worktrees', detail: 'Another worktree is inside it: /tmp/inner.' }
    }))
    await useWorktreeActions().mergeWorktree(worktree('conv-nested'))
    expect(toasts).toMatchObject([
      {
        title: 'Merged, but the worktree was kept',
        description:
          'Another worktree is inside it: /tmp/inner. You can remove this one after that.'
      }
    ])
  })

  it('keeps the entry and says why when a discard is refused', async () => {
    const wts = useWorktreesStore()
    ;(mock.api as Record<string, unknown>).worktreeDiscard = vi.fn(async () => {
      throw new Error('Another worktree is inside it: /tmp/inner.')
    })
    const wt = worktree('conv-refused-discard')
    wts.add(wt)

    const actions = useWorktreeActions()
    actions.openDiscardDialog(wt)
    actions.confirmDiscard()
    await flush()

    expect(wts.byId(wt.id)?.status).toBe('running')
    expect(toasts).toMatchObject([
      { title: 'Discard failed', description: 'Another worktree is inside it: /tmp/inner.' }
    ])
  })

  it('does NOT discard on merge conflict (keeps the worktree)', async () => {
    const wts = useWorktreesStore()
    ;(mock.api as Record<string, unknown>).worktreeMerge = vi.fn(async () => ({
      success: false,
      merged: false,
      conflict: true,
      error: 'conflict'
    }))
    const wt = worktree('conv-conflict')
    wts.add(wt)

    await useWorktreeActions().mergeWorktree(wt)

    expect(window.api.worktreeDiscard).not.toHaveBeenCalled()
    expect(wts.byId(wt.id)).toBeDefined()
  })

  it('keeps the worktree and shows the reason when the merge fails for another cause', async () => {
    const wts = useWorktreesStore()
    ;(mock.api as Record<string, unknown>).worktreeMerge = vi.fn(async () => ({
      success: false,
      merged: false,
      error: 'lint failed: a.txt'
    }))
    const wt = worktree('conv-hook')
    wts.add(wt)

    await useWorktreeActions().mergeWorktree(wt)

    expect(window.api.worktreeDiscard).not.toHaveBeenCalled()
    expect(wts.byId(wt.id)).toBeDefined()
    expect(toasts).toMatchObject([{ title: 'Merge failed', description: 'lint failed: a.txt' }])
  })

  it('discards the correct worktree on confirm and removes it from the store', async () => {
    const wts = useWorktreesStore()
    const wt = worktree('conv-b')
    wts.add(wt)

    const actions = useWorktreeActions()
    actions.openDiscardDialog(wt)
    expect(actions.discardDialogOpen.value).toBe(true)
    expect(actions.discardTarget.value?.id).toBe(wt.id)

    actions.confirmDiscard()
    // Dialog closes immediately; the worktree is marked discarding while cleanup runs.
    expect(actions.discardDialogOpen.value).toBe(false)
    expect(wts.byId(wt.id)?.status).toBe('discarding')

    await flush()
    expect(window.api.worktreeDiscard).toHaveBeenCalledWith(wt.path, wt.branch)
    expect(wts.byId(wt.id)).toBeUndefined()
  })

  it.each(['merge', 'discard'])('unbinds the chat from the folder after a %s', async (how) => {
    const chat = useChatStore()
    const wt = worktree('conv-bound')
    useWorktreesStore().add(wt)
    chat.bindChatWorktree(wt.id, wt.path, 'claude', 'conv-bound')

    const actions = useWorktreeActions()
    if (how === 'merge') {
      await actions.mergeWorktree(wt)
    } else {
      actions.openDiscardDialog(wt)
      actions.confirmDiscard()
    }
    await flush()

    expect(chat.getChatSessionFor('conv-bound').worktreePath).toBeUndefined()
  })

  it('cancelDiscard closes the dialog and acts on nothing', () => {
    const actions = useWorktreeActions()
    actions.openDiscardDialog(worktree('conv-c'))
    actions.cancelDiscard()
    expect(actions.discardDialogOpen.value).toBe(false)
    expect(actions.discardTarget.value).toBeNull()
    expect(window.api.worktreeDiscard).not.toHaveBeenCalled()
  })

  it('Preview opens a terminal in the worktree path', async () => {
    const term = useTerminalStore()
    const app = useAppStore()
    vi.spyOn(useSettingsStore(), 'get').mockReturnValue('bash')
    vi.spyOn(term, 'loadShells').mockResolvedValue(undefined as never)
    vi.spyOn(term, 'resolveShellInfo').mockReturnValue({ dialect: 'bash' } as never)
    const openTab = vi.spyOn(term, 'openTab').mockReturnValue('tab-1' as never)
    vi.spyOn(app, 'toggleTerminalPanel').mockImplementation(() => {})
    ;(mock.api as Record<string, unknown>).fsReadFile = vi.fn(async () =>
      JSON.stringify({ scripts: { dev: 'vite' } })
    )

    const wt = worktree('conv-d')
    await useWorktreeActions().previewWorktree(wt)

    expect(openTab).toHaveBeenCalledWith(expect.objectContaining({ cwd: wt.path }))
  })

  it("opens a review whose Apply writes to the worktree's file, not the main checkout's", async () => {
    Object.assign(mock.api, {
      worktreeGetDiff: vi.fn(async () => ({ files: ['src/a.ts'] })),
      fsReadFileCapped: vi.fn(async () => ({ status: 'ok', content: 'agent' })),
      gitGetFileAtRefCapped: vi.fn(async () => ({ status: 'ok', content: 'base' }))
    })
    const wt = worktree('conv-review', { path: 'C:\\wt\\feat' })
    // Queued earlier, so it sits ahead of this worktree's file.
    const old = { title: 'old.ts', language: 'typescript', originalContent: '' }
    useReviewStore().openDiff({ ...old, filepath: 'C:/repo/old.ts', modifiedContent: 'x' })

    await useWorktreeActions().reviewWorktree(wt)

    const diffs = useCodeStore().instances.flatMap((i) => i.diffTabs)
    expect(diffs.map((t) => t.applyPath)).toEqual(['C:/wt/feat/src/a.ts'])
  })

  it('FAFO run owns no worktree, so byConversationId yields none (card hides actions)', () => {
    const wts = useWorktreesStore()
    wts.add(worktree('isolated'))
    expect(wts.byConversationId('isolated')).toHaveLength(1)
    expect(wts.byConversationId('fafo-conv')).toHaveLength(0)
  })
})
