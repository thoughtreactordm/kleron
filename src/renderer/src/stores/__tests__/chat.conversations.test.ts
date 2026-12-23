import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSpace, setupHarness, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import type { ChatMessage } from '../../types'
import type { ConversationSummary } from '@shared/chatDb'
import type { StreamEvent } from '@shared/streamEvents'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'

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
    // Streamed deltas land in reactive `parts` (batched, flushed once per frame);
    // `content` is only materialized at turn completion (WS20-5). The output must
    // survive the background/restore round-trip.
    await flushFrame()
    const restored = chat.messages.find((m) => m.role === 'agent')
    expect(restored?.parts?.some((p) => p.type === 'text' && p.text === 'c1 output')).toBe(true)
  })

  it('switching to a cold conversation loads its transcript from SQLite', async () => {
    ;(h.api.chatGetMessages as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'persisted question',
          timestamp: '2026-06-01T00:00:00Z',
          sortOrder: 0,
          parts: []
        },
        {
          id: 'm2',
          role: 'agent',
          content: 'persisted answer',
          timestamp: '2026-06-01T00:00:01Z',
          sortOrder: 1,
          parts: []
        }
      ],
      hasMore: false,
      nextBeforeSortOrder: null
    })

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
    expect(chat.hasPersistentStream('resumed')).toBe(false)
  })

  it('marks a still-alive persistent stream session as such on switch-in', async () => {
    ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true)
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'live',
      sessionIds: { claude: 'sess-live', claudeAgentId: 'claude' }
    })

    await chat.switchConversation('live')
    expect(chat.hasPersistentStream('live')).toBe(true)
    expect(chat.chatSession.claudeSessionId).toBe('sess-live')
  })

  it('restores one live Codex escalation on reload even in Auto', async () => {
    const permission = {
      requestId: 'kleron-mcp:native:1',
      toolName: 'CodexCommand',
      toolInput: { command: 'echo test' }
    }
    const prompt = { type: 'agent:permission-request', agentId: 'stream:live', permission }
    ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true)
    ;(h.api.claudeStreamGetActiveTurn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      terminalId: 'stream:live',
      events: [{ type: 'turn:start', agentId: 'stream:live' }, prompt, prompt]
    })
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ id: 'live' })
    chat.setPermissionModeFor('live', 'auto')
    await chat.switchConversation('live')
    await flushFrame()
    expect(chat.focusedPermissions).toMatchObject([permission])
  })

  it('replays an active turn on switch-in when session is alive', async () => {
    ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true)
    ;(h.api.claudeStreamGetActiveTurn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      terminalId: 'stream:live',
      events: [
        {
          type: 'turn:start',
          agentId: 'stream:live',
          agentLabel: 'Gemini',
          model: 'gemini-2.5-pro'
        },
        { type: 'agent:thinking', agentId: 'stream:live', message: 'Analyzing code...' },
        {
          type: 'agent:tool-use',
          agentId: 'stream:live',
          toolName: 'view_file',
          toolInput: { path: 'a.ts' }
        },
        { type: 'agent:reasoning', agentId: 'stream:live', message: 'Proceeding with edit' }
      ]
    })
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'live',
      sessionIds: { claude: 'sess-live', claudeAgentId: 'claude' }
    })

    await chat.switchConversation('live')
    await flushFrame()

    expect(chat.hasPersistentStream('live')).toBe(true)
    expect(chat.streamingTurnTerminalId).toBe('stream:live')
    const tail = chat.messages.at(-1)
    expect(tail).toBeDefined()
    expect(tail?.streaming).toBe(true)
    expect(tail?.agentLabel).toBe('Gemini')
    expect(tail?.parts).toHaveLength(3)
    expect(tail?.parts?.[0].type).toBe('thinking')
    expect(tail?.parts?.[1].type).toBe('tool-use')
    expect(tail?.parts?.[2].type).toBe('text')

    // Pushing turn:end should complete and persist the message
    chat.ingestStreamEvent({
      type: 'turn:end',
      agentId: 'stream:live'
    } as unknown as StreamEvent)
    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    const call = (h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls.at(-1)
    expect(call?.[0]).toBe('live')
    expect(call?.[1].role).toBe('agent')
  })

  it('leaves no streaming message when getActiveTurn returns null', async () => {
    ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true)
    ;(h.api.claudeStreamGetActiveTurn as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null)
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'live-noturn',
      sessionIds: { claude: 'sess-live', claudeAgentId: 'claude' }
    })

    await chat.switchConversation('live-noturn')
    await flushFrame()

    expect(chat.hasPersistentStream('live-noturn')).toBe(true)
    expect(chat.streamingTurnTerminalId).toBeNull()
    const streaming = chat.messages.find((m) => m.streaming)
    expect(streaming).toBeUndefined()
  })

  it('replays an active turn for a brand with no sessionIds.claude (regression guard for the alive-only gate)', async () => {
    // Antigravity and http-agentic conversations never populate sessionIds.claude.
    // A regression back to `alive && sessionIds.claude` would silently drop
    // replay for exactly these brands — assert it does not.
    ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true)
    ;(h.api.claudeStreamGetActiveTurn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      terminalId: 'stream:live-nosession',
      events: [
        {
          type: 'turn:start',
          agentId: 'stream:live-nosession',
          agentLabel: 'Gemini',
          model: 'gemini-3.8-flash'
        },
        { type: 'agent:thinking', agentId: 'stream:live-nosession', message: 'Working...' }
      ]
    })
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'live-nosession',
      sessionIds: {}
    })

    await chat.switchConversation('live-nosession')
    await flushFrame()

    expect(chat.streamingTurnTerminalId).toBe('stream:live-nosession')
    const tail = chat.messages.at(-1)
    expect(tail?.streaming).toBe(true)
    expect(tail?.agentLabel).toBe('Gemini')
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
    openSpace()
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

  // B4: post-B2 the outgoing stream is no longer orphaned by Fresh — it's
  // tracked per-conversation and finalizes on its own. The decision is to keep
  // it running in the background (reachable via sidebar / future Agents panel),
  // NOT to kill it. These guards lock that intent.
  it('keeps the outgoing stream alive in the background on Fresh — does not kill it (B4)', () => {
    const c1 = 'conv-out'
    chat.currentConversationId = c1
    chat.startAgentMessage(streamTerminal(c1), 'Claude')
    chat.markPersistentStream(c1)

    chat.startNewChat()

    expect(chat.currentConversationId).toBeNull()
    // Outgoing session is NOT ended — no orphaned-vs-killed dilemma; it simply
    // keeps streaming in the background.
    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(chat.getSessionStatus(c1)).toBe('streaming')
    expect([...chat.streamingConversationIds]).toContain(c1)
  })

  it('a backgrounded outgoing stream still finalizes via idle-timeout (no stuck spinner) (B4)', async () => {
    await chat.init() // registers the onStreamIdleEnd handler
    const c1 = 'conv-out2'
    chat.currentConversationId = c1
    chat.startAgentMessage(streamTerminal(c1), 'Claude')
    chat.markPersistentStream(c1)

    chat.startNewChat()
    h.emitStreamIdleEnd({ conversationId: c1, terminalId: streamTerminal(c1) })

    // Finalized despite never being refocused — reachable + self-cleaning.
    expect(chat.getSessionStatus(c1)).toBe('timed-out')
    expect([...chat.streamingConversationIds]).not.toContain(c1)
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

    const removed = chat.removeLastTurn(null)

    expect(removed.userMsg?.id).toBe('u2')
    expect(removed.agentMsg?.id).toBe('a2')
    expect(chat.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    // Clearing the session id forces the next turn to start fresh.
    expect(chat.chatSession.claudeSessionId).toBeUndefined()
    // The welcome draft has no rows to delete.
    expect(h.api.chatDeleteMessage).not.toHaveBeenCalled()
  })

  it('removeLastTurn on the focused saved conversation also deletes both messages from SQLite', () => {
    chat.currentConversationId = 'conv-cleanup'
    chat.messages = [userMsg('u1', 'q'), agentMsg('a1', streamTerminal('c'))]
    chat.removeLastTurn('conv-cleanup')
    expect(chat.messages).toEqual([])
    expect(h.api.chatDeleteMessage).toHaveBeenCalledWith('conv-cleanup', 'a1')
    expect(h.api.chatDeleteMessage).toHaveBeenCalledWith('conv-cleanup', 'u1')
  })

  it('removeLastTurn acts on the conversation it is given, not the focused one', () => {
    const summary = (id: string, messageCount: number): ConversationSummary =>
      ({ id, title: id, messageCount, lastMessagePreview: 'stale' }) as ConversationSummary
    chat.currentConversationId = 'conv-a'
    chat.messages = [
      userMsg('ua1', 'first'),
      { ...agentMsg('aa1', streamTerminal('conv-a')), content: 'a first reply' },
      userMsg('ua2', 'second'),
      agentMsg('aa2', streamTerminal('conv-a'))
    ]
    chat.chatSession.claudeSessionId = 'sess-a'
    chat.currentConversationId = 'conv-b' // a panel bound to A, while B has focus
    chat.messages = [userMsg('ub1', 'b'), agentMsg('ab1', streamTerminal('conv-b'))]
    chat.chatSession.claudeSessionId = 'sess-b'
    chat.conversations = [summary('conv-a', 4), summary('conv-b', 2)]

    const removed = chat.removeLastTurn('conv-a')

    expect([removed.userMsg?.id, removed.agentMsg?.id]).toEqual(['ua2', 'aa2'])
    expect(chat.getMessagesFor('conv-a').map((m) => m.id)).toEqual(['ua1', 'aa1'])
    expect(chat.messages.map((m) => m.id)).toEqual(['ub1', 'ab1'])
    expect(chat.getChatSessionFor('conv-a').claudeSessionId).toBeUndefined()
    expect(chat.getChatSessionFor('conv-b').claudeSessionId).toBe('sess-b')
    expect((h.api.chatDeleteMessage as ReturnType<typeof vi.fn>).mock.calls).toEqual([
      ['conv-a', 'aa2'],
      ['conv-a', 'ua2']
    ])
    const [a, b] = chat.conversations
    expect([a.messageCount, a.lastMessagePreview]).toEqual([2, 'a first reply'])
    expect([b.messageCount, b.lastMessagePreview]).toEqual([2, 'stale'])
  })

  it('removeLastTurn on a conversation with no live state removes nothing', () => {
    chat.messages = [userMsg('u1', 'q'), agentMsg('a1', streamTerminal('c'))] // the draft
    const removed = chat.removeLastTurn('never-loaded')
    expect(removed).toEqual({ userMsg: null, agentMsg: null })
    expect(chat.messages).toHaveLength(2)
    expect(h.api.chatDeleteMessage).not.toHaveBeenCalled()
  })

  it('returns nulls when there is no agent turn to remove', () => {
    chat.messages = [userMsg('u1', 'only a question')]
    const removed = chat.removeLastTurn(null)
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
    expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith(c1, { endCommands: true })
    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(chat.streamingTurnTerminalId).toBeNull()
    expect(chat.lastSubmittedPrompt).toBe('')
    // B6 FIX: stopCurrentTurn now captures lastSubmittedPrompt BEFORE the inner
    // completeAgentMessage clears it, so the prompt is reinstated into the input
    // box. (Previously this returned '' — the latent quirk B1 locked.)
    expect(prompt).toBe('do the thing')
  })

  it('stopping a one-shot turn interrupts the terminal and reinstates the prompt', () => {
    chat.activeTerminalId = 'term-oneshot'
    chat.startAgentMessage('term-oneshot', 'Cursor')
    chat.lastSubmittedPrompt = 'one shot prompt'

    const prompt = chat.stopCurrentTurn()

    expect(h.api.terminalInterrupt).toHaveBeenCalledWith({ id: 'term-oneshot' })
    expect(chat.activeTerminalId).toBeNull()
    expect(prompt).toBe('one shot prompt')
  })

  it('returns an empty string when nothing is streaming', () => {
    expect(chat.stopCurrentTurn()).toBe('')
  })

  it('stops a BACKGROUND conversation independently of focus, without touching the focused one (B6)', () => {
    const bg = 'conv-bg'
    const fg = 'conv-fg'

    // Background conversation: start a turn, then refocus elsewhere so it is no
    // longer the focused conversation.
    chat.currentConversationId = bg
    chat.startAgentMessage(streamTerminal(bg), 'Claude')
    chat.lastSubmittedPrompt = 'background prompt'

    chat.currentConversationId = fg
    chat.startAgentMessage(streamTerminal(fg), 'Claude')
    chat.lastSubmittedPrompt = 'foreground prompt'

    // Stop the background conversation by id while fg is focused.
    const prompt = chat.stopCurrentTurn(bg)

    // Interrupted the background stream's backend session, not the focused one.
    expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith(bg, { endCommands: true })
    expect(h.api.claudeStreamInterrupt).not.toHaveBeenCalledWith(fg, expect.anything())
    expect(prompt).toBe('background prompt')
    // Foreground turn is untouched and still streaming.
    expect(chat.streamingTurnTerminalId).toBe(streamTerminal(fg))
    expect(chat.lastSubmittedPrompt).toBe('foreground prompt')
    expect(chat.getSessionStatus(bg)).not.toBe('streaming')
  })

  it('returns empty when targeting a conversation with no live state', () => {
    expect(chat.stopCurrentTurn('never-existed')).toBe('')
  })
})

describe('chat store — session status & streaming ids', () => {
  let chat: ReturnType<typeof useChatStore>
  let h: ApiMock

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('derives streaming / idle / error / timed-out / closed / null', () => {
    const convId = 'conv-status'
    expect(chat.getSessionStatus(convId)).toBeNull()

    chat.markPersistentStream(convId)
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

  it('endSession terminates a live session (model switch) and finalizes it as closed', () => {
    const convId = 'conv-switch'
    chat.markPersistentStream(convId)
    chat.startAgentMessage(streamTerminal(convId), 'Claude')
    expect(chat.getSessionStatus(convId)).toBe('streaming')

    chat.endSession(convId, 'model-switch')

    // The CLI process is ended, the idle marker dropped, and the run finalizes.
    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith(convId, 'model-switch')
    expect(chat.hasPersistentStream(convId)).toBe(false)
    expect(chat.getSessionStatus(convId)).toBe('closed')
  })

  it('endSession is a no-op for a conversation with no live session', () => {
    chat.endSession('conv-idle', 'model-switch')
    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
  })

  it('clearChat(convId) empties a bound background conversation without stealing focus', () => {
    // A bound chat panel renders `effectiveConvId` (its own conversation), which
    // can differ from the store's focus pointer. Clear must target that
    // conversation — clearing only the focus pointer left the visible transcript
    // untouched ("Clear button does nothing" after a model/conversation switch).
    const focused = 'conv-focused'
    const bound = 'conv-bound-panel'
    chat.currentConversationId = focused

    chat.startAgentMessage(streamTerminal(bound), 'Claude')
    chat.appendPart(streamTerminal(bound), { type: 'text', text: 'bound output' })
    expect(chat.getMessagesFor(bound).length).toBeGreaterThan(0)

    chat.clearChat(bound)

    // The bound conversation's transcript is emptied…
    expect(chat.getMessagesFor(bound)).toEqual([])
    // …and global focus is left alone so another panel keeps its thread.
    expect(chat.currentConversationId).toBe(focused)
  })

  it('clearChat ends the live CLI session — Clear means the session is over', () => {
    // Regression: Clear used to only wipe renderer state, leaving the persistent
    // CLI process running for hours (20–40h phantom "runs", HUD lifetime timer
    // pinned to the dead session, run never renamed). Clear must tear it down.
    const convId = 'conv-clear-ends-session'
    chat.markPersistentStream(convId)
    chat.startAgentMessage(streamTerminal(convId), 'Claude')
    expect(chat.getSessionStatus(convId)).toBe('streaming')

    chat.clearChat(convId)

    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith(convId, 'cleared')
    expect(chat.hasPersistentStream(convId)).toBe(false)
    expect(chat.getMessagesFor(convId)).toEqual([])
  })

  it('Clear and Delete reach main with no live session, since delegates can outlive one', async () => {
    chat.clearChat('conv-idle-clear')
    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith('conv-idle-clear', 'cleared')
    await chat.deleteConversation('conv-idle-delete')
    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith('conv-idle-delete', 'deleted')
  })

  it('clearChat() with no arg still resets the focused draft panel', () => {
    const convId = 'conv-focused-clear'
    chat.currentConversationId = convId
    chat.startAgentMessage(streamTerminal(convId), 'Claude')
    expect(chat.messages.length).toBeGreaterThan(0)

    chat.clearChat()

    expect(chat.currentConversationId).toBeNull()
    expect(chat.messages).toEqual([])
  })
})

describe('chat store — delete conversation', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('deleteConversation drops live state and does not throw without a docked panel', async () => {
    chat.currentConversationId = 'conv-gone'
    chat.ensureConvState('conv-gone')
    chat.addMessageTo('conv-gone', userMsg('m1', 'bye'))

    await chat.deleteConversation('conv-gone')

    expect(h.api.chatDeleteConversation).toHaveBeenCalledWith('conv-gone')
    expect(chat.getMessagesFor('conv-gone')).toEqual([])
    expect(chat.currentConversationId).toBeNull()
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

  // Antigravity resume: the main process now emits
  // `sessionId` on `turn:start` for every brand, same as Claude. These guard
  // that the renderer attributes the persisted slot to the brand that actually
  // produced it (`sessionIds[<brand>]`) instead of the fixed 'claude' key,
  // and that doing so cannot silently drop another brand's own resumable
  // session — `chatUpdateConversation` replaces the whole `sessionIds` column,
  // it does not merge, so the renderer must merge before writing.
  describe('brand-keyed sessionIds (antigravity)', () => {
    afterEach(() => {
      // `useAntigravityModels()`'s `models` ref is a module-level singleton
      // shared with the store's own useAgentConfig() — reset it so a seeded
      // fake model here never leaks into unrelated tests in this file.
      useAntigravityModels().models.value = []
    })

    it("attributes a turn:start session id to the brand that produced it, without clobbering another brand's persisted slot", async () => {
      useAntigravityModels().models.value = [{ key: 'cascade-test', displayName: 'Cascade Test' }]
      ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false)
      ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        id: 'conv-mixed',
        sessionIds: { claude: 'sess-old' },
        composerSelection: { agentId: 'antigravity:cascade-test', effort: null }
      })

      await chat.switchConversation('conv-mixed')

      // Brand is captured once, at the moment a stream actually starts (see
      // ChatSession.brand doc in chat.ts) — hydration alone can't infer it
      // here since sessionIds has no antigravity slot yet. This mutation is
      // what Chat.vue's streamSessionKickoff / useKickoff.ts's kickoff()
      // perform unconditionally right after claudeStreamStart().
      chat.chatSession.brand = 'antigravity'

      chat.ingestStreamEvent({
        type: 'turn:start',
        agentId: streamTerminal('conv-mixed'),
        sessionId: 'cascade-abc-123'
      } as unknown as StreamEvent)

      expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('conv-mixed', {
        sessionIds: { claude: 'sess-old', antigravity: 'cascade-abc-123' }
      })
    })

    it("does not re-attribute a running stream's session id to a brand the composer switched to mid-turn (regression guard)", () => {
      // The bug: setClaudeSessionId used to re-derive brand from the
      // conversation's CURRENT composer selection at write time
      // (agentConfigFor(convKey)?.brand) instead of the brand that actually
      // started the stream. Switching the composer to a different brand
      // while a turn is still running would silently attribute that turn's
      // session id to the NEW brand's slot, corrupting both.
      chat.currentConversationId = 'conv-switch'
      chat.bindChatWorktree('wt-1', '/tmp/wt-1', 'claude')
      // Captured at stream-start, same as Chat.vue/useKickoff.ts now do.
      chat.chatSession.brand = 'claude'

      // Composer moves to a different brand while the claude stream above is
      // still the one actually running.
      chat.setComposerAgent('conv-switch', {
        id: 'antigravity:cascade-test',
        label: 'Google',
        brand: 'antigravity',
        cliCommand: 'antigravity',
        shell: 'bash'
      })

      chat.setClaudeSessionId('sess-claude-1')

      expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('conv-switch', {
        sessionIds: { claude: 'sess-claude-1', claudeAgentId: 'claude' }
      })
    })

    it('hydrates a persisted antigravity session id back into chatSession and marks it a live persistent stream', async () => {
      useAntigravityModels().models.value = [{ key: 'cascade-test', displayName: 'Cascade Test' }]
      ;(h.api.claudeStreamIsAlive as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true)
      ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        id: 'conv-antigravity-resume',
        sessionIds: {
          antigravity: 'cascade-abc-123',
          antigravityAgentId: 'antigravity:cascade-test'
        },
        composerSelection: { agentId: 'antigravity:cascade-test', effort: null }
      })

      await chat.switchConversation('conv-antigravity-resume')

      // Same read-back shape the Chat.vue resume gate consumes — claudeSessionId
      // is the shared "last-run" slot every brand writes through (see the
      // ChatSession.sessionIds doc in chat.ts).
      expect(chat.chatSession.claudeSessionId).toBe('cascade-abc-123')
      expect(chat.chatSession.agentId).toBe('antigravity:cascade-test')
      expect(chat.hasPersistentStream('conv-antigravity-resume')).toBe(true)
    })
  })
})
