import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useChatStore } from '@renderer/stores/chat'
import type { AgentConfig, ChatMessage } from '@renderer/types'

// Manual `/compact [focus]` (spec-chat-compaction CC4): it rides the session
// start/resume path but goes out over `chat:compact`, never as a prompt.

const notify = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notify }))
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

import { compactUnsupportedReason, useChatSend } from '../useChatSend'

const CONV = 'conv-compact'
const CLAUDE = {
  id: 'claude',
  label: 'Claude',
  brand: 'claude',
  supportsResume: true
} as AgentConfig
const KIRO = { id: 'kiro', label: 'Kiro', brand: 'kiro' } as AgentConfig

function prior(id: string, role: 'user' | 'agent', content: string): ChatMessage {
  return { id, role, content, timestamp: '2026-12-18T00:00:00Z' }
}

describe('useChatSend: compactConversation', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    notify.mockReset()
    h = setupHarness()
    h.api.usageActivity = vi.fn()
    h.api.chatCompact = vi.fn(async () => ({ ok: true }))
    chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(CLAUDE)
    chat.currentConversationId = CONV
    chat.ensureConvState(CONV)
    chat.addMessageTo(CONV, prior('u0', 'user', 'question'))
    chat.addMessageTo(CONV, prior('a0', 'agent', 'answer'))
  })

  it('sends the focus over chat:compact on a live session, with no prompt', async () => {
    h.api.claudeStreamIsAlive = vi.fn(async () => true)
    await useChatSend().compactConversation(CONV, ' the auth refactor ')
    expect(h.api.chatCompact).toHaveBeenCalledWith(CONV, 'the auth refactor')
    expect(h.api.claudeStreamSendUser).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('Continue sends the reason to the agent and shows only "Continue"', async () => {
    h.api.claudeStreamIsAlive = vi.fn(async () => true)
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    await useChatSend().continueTurn(CONV, 'worktree-lost')
    const sent = (h.api.claudeStreamSendUser as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(sent[1]).toContain(
      "Your last turn was cut off because the chat's worktree could not be found."
    )
    const shown = chat.getMessagesFor(CONV).filter((m) => m.role === 'user')
    expect(shown.at(-1)?.displayContent).toBe('Continue')
  })

  it('reports a refusal with a Retry that compacts again', async () => {
    h.api.claudeStreamIsAlive = vi.fn(async () => true)
    h.api.chatCompact = vi.fn(async () => ({
      ok: false,
      error: 'The agent is still busy with a turn.'
    }))
    await useChatSend().compactConversation(CONV)
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't compact context",
        actions: [expect.objectContaining({ label: 'Retry' })]
      })
    )
    // The bubble opened for it is gone, not saved as "no output".
    expect(chat.getMessagesFor(CONV).map((m) => m.id)).toEqual(['u0', 'a0'])
  })

  it('refuses on a session that could not be resumed, since it holds nothing to compact', async () => {
    h.api.claudeStreamIsAlive = vi.fn(async () => false)
    await useChatSend().compactConversation(CONV)
    expect(h.api.chatCompact).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining("couldn't be resumed") })
    )
  })

  it('refuses on a brand without manual compaction, before any IPC', async () => {
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(KIRO)
    await useChatSend().compactConversation(CONV)
    expect(h.api.chatCompact).not.toHaveBeenCalled()
    expect(h.api.claudeStreamStart).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ description: "Kiro can't compact its context on request." })
    )
  })

  it('names why each brand can or cannot compact', () => {
    expect(compactUnsupportedReason(CLAUDE)).toBeNull()
    expect(compactUnsupportedReason({ ...CLAUDE, brand: 'openai' })).toBeNull()
    expect(compactUnsupportedReason({ ...CLAUDE, brand: 'antigravity' })).toBeNull()
    expect(compactUnsupportedReason({ ...CLAUDE, brand: 'cursor' })).toMatch(/Cursor/)
    expect(compactUnsupportedReason(null)).toMatch(/agent/)
  })
})
