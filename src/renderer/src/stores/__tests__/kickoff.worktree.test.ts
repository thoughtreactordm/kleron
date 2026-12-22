import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useKickoff } from '../../composables/useKickoff'
import { useChatStore } from '../chat'
import { useWorktreesStore } from '../worktrees'
import { useAppStore } from '../app'
import { useSettingsStore } from '../settings'
import type { AgentConfig, Project } from '../../types'
import { IsolationFailedError } from '@shared/chatPlacement'

// ---------------------------------------------------------------------------
// B3: worktree-create + FAFO honoring on the stream path. `resolvePlacement`
// is the shared helper streamSessionKickoff (Chat.vue) delegates to, so these
// guard its create / reuse / FAFO / fallback decisions directly.
// ---------------------------------------------------------------------------

const agent = { id: 'claude', label: 'Claude' } as AgentConfig

function openProject(path = '/proj'): void {
  useAppStore().currentProject = { path, name: 'proj' } as Project
}

describe('useKickoff.resolvePlacement — stream-path worktrees (B3)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let worktrees: ReturnType<typeof useWorktreesStore>

  beforeEach(() => {
    h = setupHarness()
    // useKickoff() instantiates the Nuxt UI toast composable, which is an
    // auto-imported global in the build and absent in the node test env.
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    openProject()
    chat = useChatStore()
    chat.currentConversationId = 'c1'
    worktrees = useWorktreesStore()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('FAFO off + no prior binding → creates a worktree, binds it, runs in it', async () => {
    ;(h.api.worktreeCreate as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'wt-c1',
      branch: 'wt/c1',
      path: '/proj/.claude/worktrees/wt-c1',
      status: 'running',
      agentLabel: 'Claude',
      terminalId: 'stream:c1',
      createdAt: '2026-06-01T00:00:00Z'
    })
    const { resolvePlacement } = useKickoff()

    const { cwd, reason } = await resolvePlacement({
      agent,
      conversationId: 'c1',
      terminalId: 'stream:c1',
      fafo: false
    })

    expect(cwd).toBe('/proj/.claude/worktrees/wt-c1')
    expect(reason).toBe('worktree-created')
    // Bound to the conversation's chatSession for reuse next turn.
    expect(chat.chatSession.worktreeId).toBe('wt-c1')
    expect(chat.chatSession.worktreePath).toBe('/proj/.claude/worktrees/wt-c1')
    // Registered in the store, tagged with the owning conversation.
    expect(worktrees.byConversationId('c1').map((w) => w.id)).toEqual(['wt-c1'])
  })

  it('FAFO on → runs in the project root, creates no worktree, leaves chatSession untouched', async () => {
    const { resolvePlacement } = useKickoff()

    const { cwd, reason } = await resolvePlacement({
      agent,
      conversationId: 'c1',
      terminalId: 'stream:c1',
      fafo: true
    })

    expect(cwd).toBe('/proj')
    expect(reason).toBe('fafo')
    expect(h.api.worktreeCreate).not.toHaveBeenCalled()
    expect(chat.chatSession.worktreeId).toBeUndefined()
    expect(worktrees.activeWorktrees).toEqual([])
  })

  it('FAFO requested but disallowed (Lite) → still creates and runs in a worktree', async () => {
    useSettingsStore().set('chat.allowFafo', false)
    ;(h.api.worktreeCreate as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'wt-c1',
      branch: 'wt/c1',
      path: '/proj/.claude/worktrees/wt-c1',
      status: 'running',
      agentLabel: 'Claude',
      terminalId: 'stream:c1',
      createdAt: '2026-06-01T00:00:00Z'
    })
    chat.setFafoFor('c1', true)
    const { resolvePlacement } = useKickoff()

    const { cwd, reason } = await resolvePlacement({
      agent,
      conversationId: 'c1',
      terminalId: 'stream:c1',
      fafo: true
    })

    expect(cwd).toBe('/proj/.claude/worktrees/wt-c1')
    expect(reason).toBe('worktree-created')
    expect(h.api.worktreeCreate).toHaveBeenCalledOnce()
    // The toggle itself reads as off, so every other kickoff path agrees.
    expect(chat.fafoFor('c1')).toBe(false)
  })

  it('reuses the already-bound worktree instead of creating a new one', async () => {
    chat.bindChatWorktree('wt-existing', '/proj/.claude/worktrees/wt-existing', 'claude')
    const { resolvePlacement } = useKickoff()

    const { cwd, reason } = await resolvePlacement({
      agent,
      conversationId: 'c1',
      terminalId: 'stream:c1',
      fafo: false
    })

    expect(cwd).toBe('/proj/.claude/worktrees/wt-existing')
    expect(reason).toBe('worktree-bound')
    expect(h.api.worktreeCreate).not.toHaveBeenCalled()
  })

  it("refuses to run in the user's checkout when a worktree can't be made", async () => {
    ;(h.api.worktreeCreate as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('git exploded')
    )
    const { resolvePlacement } = useKickoff()

    await expect(
      resolvePlacement({ agent, conversationId: 'c1', terminalId: 'stream:c1', fafo: false })
    ).rejects.toBeInstanceOf(IsolationFailedError)
  })

  it('runs in the folder when it is not a git repository: there is nothing to isolate', async () => {
    ;(h.api.worktreeCreate as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('fatal: not a git repository (or any of the parent directories): .git')
    )
    const { resolvePlacement } = useKickoff()

    const { cwd, reason } = await resolvePlacement({
      agent,
      conversationId: 'c1',
      terminalId: 'stream:c1',
      fafo: false
    })

    expect(cwd).toBe('/proj')
    expect(reason).toBe('no-git')
    expect(chat.chatSession.worktreeId).toBeUndefined()
  })
})
