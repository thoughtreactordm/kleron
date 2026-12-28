import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatPlacement } from '@shared/chatPlacement'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { setupHarness, type ApiMock } from './_harness'

// Where a chat's agent runs outlives the app: a restart carries on in the same
// place, and a chat that moves says so once.

const CONV = 'conv-1'
const checkout: ChatPlacement = { cwd: '/proj', reason: 'fafo', at: 1 }
const worktree: ChatPlacement = {
  cwd: '/proj/.claude/worktrees/wt-1',
  reason: 'worktree-created',
  worktreeId: 'wt-1',
  branch: 'wt/1',
  at: 2
}

describe('chat placement', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    chat = useChatStore()
  })

  /** A chat opened after a restart, whose stored record says where it last ran. */
  async function reopen(placement: ChatPlacement | null): Promise<void> {
    h.api.chatGetConversation = vi.fn(async () => ({
      id: CONV,
      title: 'Chat',
      sessionIds: null,
      composerSelection: null,
      cwd: '/proj',
      placement
    }))
    h.api.chatGetMessages = vi.fn(async () => ({ messages: [], hasMore: false }))
    await chat.hydrateConversation(CONV)
  }

  const systemLines = (): string[] =>
    chat
      .getMessagesFor(CONV)
      .filter((m) => m.role === 'system')
      .map((m) => m.content)

  it('turns FAFO back on after a restart for a chat that ran in the checkout', async () => {
    await reopen(checkout)
    expect(chat.fafoFor(CONV)).toBe(true)
    expect(chat.placementFor(CONV)).toEqual(checkout)
  })

  it('leaves FAFO off for a chat that ran in a worktree, or has no record', async () => {
    await reopen(worktree)
    expect(chat.fafoFor(CONV)).toBe(false)
  })

  it('never restores FAFO where it is not allowed', async () => {
    useSettingsStore().set('chat.allowFafo', false)
    await reopen(checkout)
    expect(chat.fafoFor(CONV)).toBe(false)
  })

  it('saves where a session started, with no extra line for a chat that stays put', () => {
    chat.recordPlacement(CONV, checkout)
    chat.recordPlacement(CONV, { ...checkout, at: 5 })
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith(CONV, { placement: checkout })
    expect(systemLines()).toEqual([])
  })

  it('adds one line above the reply when the chat moves', () => {
    chat.recordPlacement(CONV, checkout)
    chat.addMessageTo(CONV, {
      id: 'u1',
      role: 'user',
      content: 'go on',
      timestamp: '2026-12-22T00:00:00Z'
    })
    chat.startAgentMessage(`stream:${CONV}`, 'Claude')
    chat.recordPlacement(CONV, worktree)

    expect(systemLines()).toEqual(['Now working in worktree wt-1, on wt/1. Before: your checkout.'])
    expect(chat.getMessagesFor(CONV).map((m) => m.role)).toEqual(['user', 'system', 'agent'])
  })
})
