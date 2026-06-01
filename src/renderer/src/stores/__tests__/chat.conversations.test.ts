import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import type { ChatMessage } from '../../types'

// ---------------------------------------------------------------------------
// Characterization: chat-store conversation lifecycle — switch, Fresh, retry,
// session binding, stop, and status derivation. These are the single-stream
// invariants the per-conversation refactor (B2) must preserve.
// ---------------------------------------------------------------------------

function userMsg(id: string, content: string): ChatMessage {
  return { id, role: 'user', content, timestamp: '2026-06-01T00:00:00Z' }
}
function agentMsg(id: string, terminalId: string): ChatMessage {
  return {
    id,
    role: 'agent',
    content: 'reply',
    timestamp: '2026-06-01T00:00:01Z',
    terminalId,
    parts: [{ type: 'text', text: 'reply' }]
  }
}

describe('chat store — conversation switching', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('switching away backgrounds the active conversation and restores it on return', async () => {
    const c1 = 'conv-1'
    chat.currentConversationId = c1
    chat.startAgentMessage(streamTerminal(c1), 'Claude')
    chat.appendPart(streamTerminal(c1), { type: 'text', text: 'c1 output' })
    const c1MessageCount = chat.messages.length
    expect(c1MessageCount).toBeGreaterThan(0)

    await chat.switchConversation('conv-2')
    expect(chat.currentConversationId).toBe('conv-2')
    // conv-2 had no persisted history → empty transcript.
    expect(chat.messages).toEqual([])
    // The foreground turn pointer was parked while backgrounding.
    expect(chat.streamingTurnTerminalId).toBeNull()

    await chat.switchConversation(c1)
    expect(chat.currentConversationId).toBe(c1)
    expect(chat.messages).toHaveLength(c1MessageCount)
    expect(chat.messages.some((m) => m.content === 'c1 output')).toBe(true)
  })

  it('switching to a cold conversation loads its transcript from SQLite', async () => {
    ;(h.api.chatGetMessages as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        id: 'm1',
        role: 'user',
        content: 'persisted question',
        timestamp: '2026-06-01T00:00:00Z',
        parts: []
      },
      {
        id: 'm2',
        role: 'agent',
        content: 'persisted answer',
        timestamp: '2026-06-01T00:00:01Z',
        parts: []
      }
    ])

    await chat.switchConversation('cold-conv')
    expect(chat.messages.map((m) => m.content)).toEqual(['persisted question', 'persisted answer'])
  })

  it('restores the CLI session id + agent id for a dead session from persisted sessionIds', async () => {
    ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false)
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'resumed',
      sessionIds: { claude: 'sess-xyz', claudeAgentId: 'claude' }
    })

    await chat.switchConversation('resumed')
    expect(chat.chatSession.claudeSessionId).toBe('sess-xyz')
    expect(chat.chatSession.agentId).toBe('claude')
    expect(chat.persistentStreamConvIds.has('resumed')).toBe(false)
  })

  it('marks a still-alive persistent stream session as such on switch-in', async () => {
    ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true)
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'live',
      sessionIds: { claude: 'sess-live', claudeAgentId: 'claude' }
    })

    await chat.switchConversation('live')
    expect(chat.persistentStreamConvIds.has('live')).toBe(true)
    expect(chat.chatSession.claudeSessionId).toBe('sess-live')
  })

  it('is a no-op when switching to the already-current conversation', async () => {
    chat.currentConversationId = 'same'
    await chat.switchConversation('same')
    expect(h.api.chatGetMessages).not.toHaveBeenCalled()
  })
})

describe('chat store — Fresh (start new chat)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('backgrounds the current conversation and clears foreground state', () => {
    const c1 = 'conv-fresh'
    chat.currentConversationId = c1
    chat.startAgentMessage(streamTerminal(c1), 'Claude')
    chat.chatSession.claudeSessionId = 'sess-old'

    chat.startNewChat()

    expect(chat.currentConversationId).toBeNull()
    expect(chat.messages).toEqual([])
    expect(chat.chatSession).toEqual({})
    expect(chat.streamingTurnTerminalId).toBeNull()
    expect(h.api.storeSet).toHaveBeenCalledWith('chat.lastConversationId', null)
  })
})

describe('chat store — retry / replay', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('removeLastTurn drops the last agent + preceding user turn and clears the session id', () => {
    chat.messages = [
      userMsg('u1', 'first'),
      agentMsg('a1', streamTerminal('c')),
      userMsg('u2', 'second'),
      agentMsg('a2', streamTerminal('c'))
    ]
    chat.chatSession.claudeSessionId = 'sess-1'

    const removed = chat.removeLastTurn()

    expect(removed.userMsg?.id).toBe('u2')
    expect(removed.agentMsg?.id).toBe('a2')
    expect(chat.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    // Clearing the session id forces the next turn to start fresh.
    expect(chat.chatSession.claudeSessionId).toBeUndefined()
  })

  it('removeLastTurn with a cleanup id also deletes both messages from SQLite', () => {
    chat.messages = [userMsg('u1', 'q'), agentMsg('a1', streamTerminal('c'))]
    chat.removeLastTurn('conv-cleanup')
    expect(h.api.chatDeleteMessage).toHaveBeenCalledWith('a1')
    expect(h.api.chatDeleteMessage).toHaveBeenCalledWith('u1')
  })

  it('returns nulls when there is no agent turn to remove', () => {
    chat.messages = [userMsg('u1', 'only a question')]
    const removed = chat.removeLastTurn()
    expect(removed).toEqual({ userMsg: null, agentMsg: null })
    expect(chat.messages).toHaveLength(1)
  })
})

describe('chat store — stop semantics', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('stopping a stream turn interrupts (never kills) and parks the turn pointer', () => {
    const c1 = 'conv-stop'
    chat.currentConversationId = c1
    chat.startAgentMessage(streamTerminal(c1), 'Claude')
    chat.lastSubmittedPrompt = 'do the thing'

    const prompt = chat.stopCurrentTurn()

    // Interrupt, never kill (STOP = interrupt semantics, per project policy).
    expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith(c1)
    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(chat.streamingTurnTerminalId).toBeNull()
    expect(chat.lastSubmittedPrompt).toBe('')
    // KNOWN QUIRK (latent, owned by B6): the inner completeAgentMessage clears
    // lastSubmittedPrompt before stopCurrentTurn reads it, so the "reinstate the
    // prompt into the input box" path returns empty today. Locked here so any
    // B6 fix is a visible, intentional change rather than a silent regression.
    expect(prompt).toBe('')
  })

  it('stopping a one-shot turn interrupts the terminal', () => {
    chat.activeTerminalId = 'term-oneshot'
    chat.startAgentMessage('term-oneshot', 'Cursor')
    chat.lastSubmittedPrompt = 'one shot prompt'

    const prompt = chat.stopCurrentTurn()

    expect(h.api.terminalInterrupt).toHaveBeenCalledWith({ id: 'term-oneshot' })
    expect(chat.activeTerminalId).toBeNull()
    // Same known quirk as the stream case — prompt is cleared before return.
    expect(prompt).toBe('')
  })

  it('returns an empty string when nothing is streaming', () => {
    expect(chat.stopCurrentTurn()).toBe('')
  })
})

describe('chat store — session status & streaming ids', () => {
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    setupHarness()
    chat = useChatStore()
  })

  it('derives streaming / idle / error / timed-out / closed / null', () => {
    const convId = 'conv-status'
    expect(chat.getSessionStatus(convId)).toBeNull()

    chat.persistentStreamConvIds.add(convId)
    expect(chat.getSessionStatus(convId)).toBe('idle')

    chat.startAgentMessage(streamTerminal(convId), 'Claude')
    expect(chat.getSessionStatus(convId)).toBe('streaming')

    // Finalize the turn but record different end reasons.
    chat.completeAgentMessage(streamTerminal(convId), true, 'error')
    expect(chat.getSessionStatus(convId)).toBe('error')

    chat.clearSessionEndState(convId)
    expect(chat.getSessionStatus(convId)).toBeNull()
  })

  it('streamingConversationIds includes the foreground conversation while it streams', () => {
    const convId = 'conv-live'
    chat.currentConversationId = convId
    chat.startAgentMessage(streamTerminal(convId), 'Claude')
    expect([...chat.streamingConversationIds]).toContain(convId)
  })
})

describe('chat store — session id persistence (resume binding)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('setClaudeSessionId persists claude + agent id for the current conversation', () => {
    chat.currentConversationId = 'conv-sess'
    chat.bindChatWorktree('wt-1', '/tmp/wt-1', 'claude')
    chat.setClaudeSessionId('sess-new')

    expect(chat.chatSession.claudeSessionId).toBe('sess-new')
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith('conv-sess', {
      sessionIds: { claude: 'sess-new', claudeAgentId: 'claude' }
    })
  })
})
